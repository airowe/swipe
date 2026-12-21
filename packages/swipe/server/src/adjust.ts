import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import {
  ensureTokenImports,
  sourceTokenBindings,
  tokenDisplayForContext,
  tokenExpressionFromNode,
  tokenOptions,
  type TokenContext,
} from './tokens';
import {
  COLOR_ROLES,
  REORDER_MAP_REASON,
  isPermutation,
  normalizeHex,
  type AdjustChange,
  type AdjustModel,
  type ColorControl,
  type ColorRole,
  type NumberControl,
  type ReorderInfo,
  type ShadowControl,
  type StyleChange,
} from '../../shared/adjust';

type ComponentFn = t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression;

type StylePropInfo = {
  key: string;
  valueNode: t.Node;
  literal: string | number | null;
};

type StyleObjectInfo = {
  name: string;
  node: t.ObjectExpression;
  props: Map<string, StylePropInfo>;
};

type EditResult = { ok: true; source: string } | { ok: false; reason: string };

export type UnsupportedChange = {
  change: AdjustChange;
  reason: string;
};

export type ApplyResult = {
  source: string;
  applied: AdjustChange[];
  unsupported: UnsupportedChange[];
};

const NO_STATIC_CHILDREN_REASON =
  "Reordering isn't supported here — no static JSX children were found.";
const EXPRESSION_CHILDREN_REASON =
  "Reordering isn't supported here — some children are rendered from expressions.";
const FEW_CHILDREN_REASON =
  "Reordering isn't supported here — there are fewer than two static children.";

function parseSource(source: string): t.Program {
  return parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program;
}

function walk(node: t.Node | null | undefined, visit: (node: t.Node) => boolean | void): void {
  if (!node || typeof node !== 'object') return;
  if (visit(node) === false) return;
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range' || key === 'extra') continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === 'object' && 'type' in child) walk(child as t.Node, visit);
      }
    } else if (value && typeof value === 'object' && 'type' in value) {
      walk(value as t.Node, visit);
    }
  }
}

function isComponentFunction(node: t.Node | null | undefined): node is ComponentFn {
  return (
    node?.type === 'FunctionDeclaration' ||
    node?.type === 'ArrowFunctionExpression' ||
    node?.type === 'FunctionExpression'
  );
}

function topLevelFunction(program: t.Program, name: string): ComponentFn | null {
  for (const statement of program.body) {
    if (statement.type === 'FunctionDeclaration' && statement.id?.name === name) return statement;
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        if (
          declarator.id.type === 'Identifier' &&
          declarator.id.name === name &&
          isComponentFunction(declarator.init)
        ) {
          return declarator.init;
        }
      }
    }
  }
  return null;
}

function findComponentFunction(program: t.Program, name: string): ComponentFn | null {
  for (const statement of program.body) {
    if (statement.type === 'ExportNamedDeclaration') {
      const declaration = statement.declaration;
      if (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === name) {
        return declaration;
      }
      if (declaration?.type === 'VariableDeclaration') {
        for (const declarator of declaration.declarations) {
          if (
            declarator.id.type === 'Identifier' &&
            declarator.id.name === name &&
            isComponentFunction(declarator.init)
          ) {
            return declarator.init;
          }
        }
      }
      for (const specifier of statement.specifiers) {
        if (
          specifier.type === 'ExportSpecifier' &&
          specifier.exported.type === 'Identifier' &&
          specifier.exported.name === name
        ) {
          const local = topLevelFunction(program, specifier.local.name);
          if (local) return local;
        }
      }
    }
    if (statement.type === 'ExportDefaultDeclaration' && isComponentFunction(statement.declaration)) {
      const declaration = statement.declaration;
      if (
        (declaration.type === 'FunctionDeclaration' || declaration.type === 'FunctionExpression') &&
        declaration.id?.name === name
      ) {
        return declaration;
      }
    }
  }
  const named = topLevelFunction(program, name);
  if (named) return named;
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration' && isComponentFunction(statement.declaration)) {
      return statement.declaration;
    }
  }
  return null;
}

function unwrapJsx(node: t.Node | null | undefined): t.JSXElement | t.JSXFragment | null {
  if (!node) return null;
  if (node.type === 'JSXElement' || node.type === 'JSXFragment') return node;
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSTypeAssertion'
  ) {
    return unwrapJsx(node.expression);
  }
  return null;
}

function findReturnedJsx(fn: ComponentFn): t.JSXElement | t.JSXFragment | null {
  if (fn.body.type !== 'BlockStatement') return unwrapJsx(fn.body);
  let found: t.JSXElement | t.JSXFragment | null = null;
  walk(fn.body, (node) => {
    if (found) return false;
    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression'
    ) {
      return false;
    }
    if (node.type === 'ReturnStatement') {
      found = unwrapJsx(node.argument);
      return false;
    }
    return undefined;
  });
  return found;
}

function propertyName(node: t.Node): string | null {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return node.value;
  return null;
}

function literalValue(node: t.Node): string | number | null {
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'NumericLiteral') return node.value;
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument.type === 'NumericLiteral'
  ) {
    return -node.argument.value;
  }
  return null;
}

function isStyleSheetCreate(node: t.CallExpression): boolean {
  const callee = node.callee;
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'StyleSheet' &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'create'
  );
}

function findStyleObjects(program: t.Program): Map<string, StyleObjectInfo> {
  const styles = new Map<string, StyleObjectInfo>();
  walk(program, (node) => {
    if (node.type !== 'CallExpression' || !isStyleSheetCreate(node)) return;
    const arg = node.arguments[0];
    if (!arg || arg.type !== 'ObjectExpression') return;
    for (const property of arg.properties) {
      if (property.type !== 'ObjectProperty' || property.computed) continue;
      const name = propertyName(property.key);
      if (!name || property.value.type !== 'ObjectExpression') continue;
      const props = new Map<string, StylePropInfo>();
      for (const entry of property.value.properties) {
        if (entry.type !== 'ObjectProperty' || entry.computed) continue;
        const key = propertyName(entry.key);
        if (!key) continue;
        const valueNode = entry.value;
        props.set(key, { key, valueNode, literal: literalValue(valueNode) });
      }
      styles.set(name, { name, node: property.value, props });
    }
  });
  return styles;
}

function styleNameFromExpression(expression: t.Node | null | undefined): string | null {
  if (!expression) return null;
  if (
    expression.type === 'MemberExpression' &&
    !expression.computed &&
    expression.object.type === 'Identifier' &&
    expression.property.type === 'Identifier'
  ) {
    return expression.property.name;
  }
  if (expression.type === 'ArrayExpression') {
    for (const element of expression.elements) {
      if (!element || element.type === 'SpreadElement') continue;
      const name = styleNameFromExpression(element);
      if (name) return name;
    }
  }
  return null;
}

function styleNameOf(element: t.JSXElement): string | null {
  for (const attribute of element.openingElement.attributes) {
    if (attribute.type !== 'JSXAttribute') continue;
    if (attribute.name.type !== 'JSXIdentifier' || attribute.name.name !== 'style') continue;
    if (attribute.value?.type === 'JSXExpressionContainer') {
      return styleNameFromExpression(attribute.value.expression);
    }
  }
  return null;
}

function roleForProperty(property: string): ColorRole | null {
  if (property === 'backgroundColor') return 'background';
  if (property === 'color') return 'text';
  if (property === 'borderColor') return 'accent';
  return null;
}

function collectColors(
  styles: Map<string, StyleObjectInfo>,
  source: string,
  tokenContext?: TokenContext,
  bindings?: Map<string, string>,
): ColorControl[] {
  const groups = new Map<string, ColorControl>();
  const controls: ColorControl[] = [];
  for (const style of styles.values()) {
    for (const prop of style.props.values()) {
      const role = roleForProperty(prop.key);
      if (!role) continue;
      const target = { styleName: style.name, property: prop.key };
      const hex = typeof prop.literal === 'string' ? normalizeHex(prop.literal) : null;
      if (hex) {
        const id = `${role}:${hex}`;
        const existing = groups.get(id);
        if (existing) {
          existing.targets.push(target);
        } else {
          const control: ColorControl = {
            id,
            role,
            value: hex,
            display: hex,
            literal: true,
            targets: [target],
          };
          groups.set(id, control);
          controls.push(control);
        }
        continue;
      }
      if (tokenContext && bindings) {
        const expr = tokenExpressionFromNode(prop.valueNode, tokenContext, bindings);
        if (expr && tokenContext.expressions.has(expr)) {
          const token = tokenDisplayForContext(tokenContext, expr);
          if (token?.kind === 'color') {
            const id = `${role}:${expr}`;
            const existing = groups.get(id);
            if (existing) {
              existing.targets.push(target);
            } else {
              const control: ColorControl = {
                id,
                role,
                value: String(token.value),
                display: expr,
                literal: false,
                token: expr,
                targets: [target],
              };
              groups.set(id, control);
              controls.push(control);
            }
            continue;
          }
        }
      }
      const start = prop.valueNode.start ?? 0;
      const end = prop.valueNode.end ?? start;
      controls.push({
        id: `${role}:${style.name}.${prop.key}`,
        role,
        value: null,
        display: typeof prop.literal === 'string' ? prop.literal : source.slice(start, end),
        literal: prop.literal !== null,
        targets: [target],
      });
    }
  }
  const order = new Map<ColorRole, number>(COLOR_ROLES.map((role, index) => [role, index]));
  return controls
    .map((control, index) => ({ control, index }))
    .sort((a, b) => {
      const roleDelta = (order.get(a.control.role) ?? 0) - (order.get(b.control.role) ?? 0);
      return roleDelta !== 0 ? roleDelta : a.index - b.index;
    })
    .map((entry) => entry.control);
}

function numberControl(
  style: StyleObjectInfo,
  property: string,
  tokenContext?: TokenContext,
  bindings?: Map<string, string>,
): NumberControl {
  const prop = style.props.get(property);
  if (!prop) return { styleName: style.name, property, value: null, literal: true };
  if (typeof prop.literal === 'number') {
    return { styleName: style.name, property, value: prop.literal, literal: true };
  }
  if (tokenContext && bindings) {
    const expr = tokenExpressionFromNode(prop.valueNode, tokenContext, bindings);
    if (expr && tokenContext.expressions.has(expr)) {
      const token = tokenDisplayForContext(tokenContext, expr);
      if (token && typeof token.value === 'number') {
        return {
          styleName: style.name,
          property,
          value: token.value,
          literal: false,
          token: expr,
        };
      }
    }
  }
  return {
    styleName: style.name,
    property,
    value: null,
    literal: prop.literal !== null,
  };
}

function shadowControl(style: StyleObjectInfo): ShadowControl {
  const prop = style.props.get('boxShadow');
  if (!prop) return { styleName: style.name, property: 'boxShadow', value: false, literal: true };
  const literal = typeof prop.literal === 'string';
  return {
    styleName: style.name,
    property: 'boxShadow',
    value: literal && prop.literal !== 'none' && prop.literal !== '',
    literal,
  };
}

function significantChildren(root: t.JSXElement): t.Node[] {
  const children: t.Node[] = [];
  for (const child of root.children) {
    if (child.type === 'JSXText') {
      if (child.value.trim() !== '') children.push(child);
      continue;
    }
    if (child.type === 'JSXExpressionContainer' && child.expression.type === 'JSXEmptyExpression') {
      continue;
    }
    children.push(child);
  }
  return children;
}

function isMapExpression(expression: t.Node): boolean {
  if (expression.type !== 'CallExpression') return false;
  const callee = expression.callee;
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'map'
  );
}

function jsxName(name: t.JSXElement['openingElement']['name']): string {
  if (name.type === 'JSXIdentifier') return name.name;
  if (name.type === 'JSXMemberExpression') return `${jsxName(name.object)}.${name.property.name}`;
  return 'Fragment';
}

function childText(element: t.JSXElement): string | null {
  for (const child of element.children) {
    if (child.type === 'JSXText') {
      const text = child.value.replace(/\s+/g, ' ').trim();
      if (text) return text.length > 18 ? `${text.slice(0, 18)}…` : text;
    }
    if (child.type === 'JSXExpressionContainer' && child.expression.type === 'StringLiteral') {
      const text = child.expression.value.trim();
      if (text) return text.length > 18 ? `${text.slice(0, 18)}…` : text;
    }
  }
  return null;
}

function elementLabel(element: t.JSXElement): string {
  const parts = [jsxName(element.openingElement.name)];
  const styleName = styleNameOf(element);
  if (styleName) parts.push(`· ${styleName}`);
  const text = childText(element);
  if (text) parts.push(`"${text}"`);
  return parts.join(' ');
}

function analyzeReorder(root: t.JSXElement | null): ReorderInfo {
  if (!root) return { reorderable: false, reason: NO_STATIC_CHILDREN_REASON };
  const children = significantChildren(root);
  let hasMap = false;
  let hasOther = false;
  const statics: t.JSXElement[] = [];
  for (const child of children) {
    if (child.type === 'JSXElement') {
      statics.push(child);
    } else if (child.type === 'JSXExpressionContainer') {
      if (isMapExpression(child.expression)) hasMap = true;
      else hasOther = true;
    } else {
      hasOther = true;
    }
  }
  if (hasMap) return { reorderable: false, reason: REORDER_MAP_REASON };
  if (hasOther) return { reorderable: false, reason: EXPRESSION_CHILDREN_REASON };
  if (statics.length < 2) return { reorderable: false, reason: FEW_CHILDREN_REASON };
  return {
    reorderable: true,
    children: statics.map((element, index) => ({ index, label: elementLabel(element) })),
  };
}

function emptyModel(): AdjustModel {
  return {
    colors: [],
    spacingSupported: false,
    padding: null,
    gap: null,
    radius: null,
    width: null,
    height: null,
    borderWidth: null,
    shadow: null,
    reorder: { reorderable: false, reason: NO_STATIC_CHILDREN_REASON },
  };
}

export function analyzeComponent(
  source: string,
  name: string,
  tokenContext?: TokenContext,
): AdjustModel {
  let program: t.Program;
  try {
    program = parseSource(source);
  } catch {
    return emptyModel();
  }
  const styles = findStyleObjects(program);
  const bindings = tokenContext ? sourceTokenBindings(source, tokenContext) : undefined;
  const colors = collectColors(styles, source, tokenContext, bindings);
  const fn = findComponentFunction(program, name);
  const root = fn ? findReturnedJsx(fn) : null;
  const rootElement = root && root.type === 'JSXElement' ? root : null;
  const rootStyleName = rootElement ? styleNameOf(rootElement) : null;
  const rootStyle = rootStyleName ? styles.get(rootStyleName) ?? null : null;
  const paddingKey = rootStyle
    ? ['padding', 'paddingHorizontal', 'paddingVertical'].find((key) => rootStyle.props.has(key)) ?? 'padding'
    : null;
  const options = tokenContext ? tokenOptions(tokenContext) : null;
  return {
    colors,
    spacingSupported: rootStyle !== null,
    padding: rootStyle && paddingKey ? numberControl(rootStyle, paddingKey, tokenContext, bindings) : null,
    gap: rootStyle ? numberControl(rootStyle, 'gap', tokenContext, bindings) : null,
    radius: rootStyle ? numberControl(rootStyle, 'borderRadius', tokenContext, bindings) : null,
    width: rootStyle ? numberControl(rootStyle, 'width', tokenContext, bindings) : null,
    height: rootStyle ? numberControl(rootStyle, 'height', tokenContext, bindings) : null,
    borderWidth: rootStyle ? numberControl(rootStyle, 'borderWidth', tokenContext, bindings) : null,
    shadow: rootStyle ? shadowControl(rootStyle) : null,
    reorder: analyzeReorder(rootElement),
    ...(options
      ? {
          tokenColors: options.colors,
          tokenSpacing: options.spacing,
          tokenRadius: options.radius,
        }
      : {}),
  };
}

function formatLiteral(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const escaped = value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');
  return `'${escaped}'`;
}

function lineIndentAt(source: string, position: number): string {
  const lineStart = source.lastIndexOf('\n', position - 1) + 1;
  const match = /^\s*/.exec(source.slice(lineStart));
  return match ? match[0] : '';
}

function applyStyleChange(
  source: string,
  change: StyleChange,
  tokenContext?: TokenContext,
): EditResult {
  if (typeof change.value === 'number' && !Number.isFinite(change.value)) {
    return { ok: false, reason: 'value must be a finite number' };
  }
  if (typeof change.value !== 'string' && typeof change.value !== 'number') {
    return { ok: false, reason: 'value must be a string or number' };
  }
  const tokenSet = tokenContext?.expressions;
  const isTokenValue = typeof change.value === 'string' && !!tokenSet && tokenSet.has(change.value);
  let program: t.Program;
  try {
    program = parseSource(source);
  } catch (error) {
    return { ok: false, reason: `parse: ${(error as Error).message}` };
  }
  const style = findStyleObjects(program).get(change.styleName);
  if (!style) return { ok: false, reason: `style ${change.styleName} is not defined in this file` };
  const literal = isTokenValue ? (change.value as string) : formatLiteral(change.value);
  const finish = (next: string): EditResult => ({
    ok: true,
    source: isTokenValue && tokenContext
      ? ensureTokenImports(next, [change.value as string], tokenContext)
      : next,
  });
  const prop = style.props.get(change.property);
  if (prop) {
    const node = prop.valueNode;
    const bindings = tokenContext ? sourceTokenBindings(source, tokenContext) : undefined;
    const currentExpr =
      tokenContext && bindings ? tokenExpressionFromNode(node, tokenContext, bindings) : null;
    const currentIsToken = !!currentExpr && !!tokenSet?.has(currentExpr);
    const isString = node.type === 'StringLiteral';
    const isNumber =
      node.type === 'NumericLiteral' ||
      (node.type === 'UnaryExpression' &&
        node.operator === '-' &&
        node.argument.type === 'NumericLiteral');
    if (!currentIsToken && !isString && !isNumber) {
      return {
        ok: false,
        reason: `the current ${change.property} value is not a literal in this file`,
      };
    }
    if (!currentIsToken && isString && typeof change.value !== 'string') {
      return { ok: false, reason: `${change.property} is a string literal` };
    }
    if (!currentIsToken && isNumber && typeof change.value !== 'number' && !isTokenValue) {
      return { ok: false, reason: `${change.property} is a number literal` };
    }
    if (node.start == null || node.end == null) {
      return { ok: false, reason: 'missing source positions' };
    }
    return finish(source.slice(0, node.start) + literal + source.slice(node.end));
  }
  const obj = style.node;
  if (obj.start == null || obj.end == null) {
    return { ok: false, reason: 'missing source positions' };
  }
  if (obj.properties.length === 0) {
    const indent = lineIndentAt(source, obj.start);
    const replacement = `{\n${indent}  ${change.property}: ${literal},\n${indent}}`;
    return finish(source.slice(0, obj.start) + replacement + source.slice(obj.end));
  }
  const first = obj.properties[0];
  if (first.start == null) return { ok: false, reason: 'missing source positions' };
  const lineStart = source.lastIndexOf('\n', first.start - 1) + 1;
  const prefix = source.slice(lineStart, first.start);
  if (/^\s*$/.test(prefix)) {
    const insertion = `${prefix}${change.property}: ${literal},\n`;
    return finish(source.slice(0, lineStart) + insertion + source.slice(lineStart));
  }
  const insertion = `${change.property}: ${literal}, `;
  return finish(source.slice(0, first.start) + insertion + source.slice(first.start));
}

function applyReorderChange(
  source: string,
  name: string,
  order: readonly number[],
): EditResult {
  let program: t.Program;
  try {
    program = parseSource(source);
  } catch (error) {
    return { ok: false, reason: `parse: ${(error as Error).message}` };
  }
  const fn = findComponentFunction(program, name);
  const root = fn ? findReturnedJsx(fn) : null;
  if (!root || root.type !== 'JSXElement') {
    return { ok: false, reason: NO_STATIC_CHILDREN_REASON };
  }
  const children = significantChildren(root);
  const statics = children.filter((child): child is t.JSXElement => child.type === 'JSXElement');
  if (statics.length !== children.length) {
    const hasMap = children.some(
      (child) => child.type === 'JSXExpressionContainer' && isMapExpression(child.expression),
    );
    return { ok: false, reason: hasMap ? REORDER_MAP_REASON : EXPRESSION_CHILDREN_REASON };
  }
  if (!isPermutation(order, statics.length)) {
    return { ok: false, reason: 'order must be a permutation of the static children' };
  }
  if (order.every((value, index) => value === index)) return { ok: true, source };
  const chunks: string[] = [];
  for (let index = 0; index < statics.length; index += 1) {
    const start = index === 0 ? root.openingElement.end : statics[index - 1].end;
    const end = statics[index].end;
    if (start == null || end == null) return { ok: false, reason: 'missing source positions' };
    chunks.push(source.slice(start, end));
  }
  const regionStart = root.openingElement.end;
  const regionEnd = statics[statics.length - 1].end;
  if (regionStart == null || regionEnd == null) {
    return { ok: false, reason: 'missing source positions' };
  }
  const reordered = order.map((original) => chunks[original]).join('');
  return {
    ok: true,
    source: source.slice(0, regionStart) + reordered + source.slice(regionEnd),
  };
}

export function applyChanges(
  source: string,
  name: string,
  changes: readonly AdjustChange[],
  tokenContext?: TokenContext,
): ApplyResult {
  let current = source;
  const applied: AdjustChange[] = [];
  const unsupported: UnsupportedChange[] = [];
  for (const change of changes) {
    const result =
      change.kind === 'style'
        ? applyStyleChange(current, change, tokenContext)
        : applyReorderChange(current, name, change.order);
    if (result.ok) {
      current = result.source;
      applied.push(change);
    } else {
      unsupported.push({ change, reason: result.reason });
    }
  }
  return { source: current, applied, unsupported };
}

export function describeChange(
  change: AdjustChange,
  tokenExpressions?: ReadonlySet<string>,
): string {
  if (change.kind === 'style') {
    const value =
      typeof change.value === 'string' && tokenExpressions?.has(change.value)
        ? change.value
        : formatLiteral(change.value);
    return `styles.${change.styleName}.${change.property} = ${value}`;
  }
  return `reorder the direct JSX children of the root element to the original positions ${change.order.join(', ')} (new first child is original position ${change.order[0]}, and so on)`;
}

export function buildAdjustPrompt(input: {
  name: string;
  source: string;
  changes: readonly AdjustChange[];
  signature: string;
  allowedImports: readonly string[];
  tokenExpressions?: ReadonlySet<string>;
}): string {
  const hookRule = input.signature
    ? `Keep exactly the same hooks, in the same order and with the same arguments. The hook signature must match: ${input.signature}`
    : 'The original has no hooks, so do not use any hooks.';
  return [
    'Edit one React Native component to apply these exact changes. Return only the complete TSX source, with no explanation and no markdown fences.',
    '',
    `Component: ${input.name}`,
    'Changes:',
    ...input.changes.map((change) => `- ${describeChange(change, input.tokenExpressions)}`),
    '',
    'Rules:',
    "- Keep the file's exports exactly as they are: same export kind, names and other exports.",
    '- Apply exactly these values; do not change anything else in the file, including formatting, comments and other styles.',
    '- Keep the StyleSheet.create object and the component structure; only edit what the changes require.',
    `- ${hookRule}`,
    `- Only import from these modules: ${input.allowedImports.join(', ')}. Do not add imports.`,
    '',
    'Current source:',
    input.source,
  ].join('\n');
}
