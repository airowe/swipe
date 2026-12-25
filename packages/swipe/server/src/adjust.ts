import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import {
  applyTextEdits,
  commaBetween,
  isBlankOrComment,
  lineEndAt,
  lineStartAt,
  type TextEdit,
} from './sourceText';
import {
  ensureTokenImports,
  localTokenExpression,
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
  key: string;
  sheet: string | null;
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
  const finalReturn = [...fn.body.body].reverse().find((statement) => statement.type === 'ReturnStatement');
  const finalJsx = finalReturn?.type === 'ReturnStatement' ? unwrapJsx(finalReturn.argument) : null;
  if (finalJsx) return finalJsx;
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

function unwrapExpression(node: t.Node | null | undefined): t.Node | null {
  if (
    node?.type === 'TSAsExpression' ||
    node?.type === 'TSSatisfiesExpression' ||
    node?.type === 'TSNonNullExpression' ||
    node?.type === 'TSTypeAssertion'
  ) {
    return unwrapExpression(node.expression);
  }
  return node ?? null;
}

function entryKey(entry: t.ObjectExpression['properties'][number]): string | null {
  if (entry.type === 'SpreadElement') return null;
  if (entry.computed) return entry.key.type === 'StringLiteral' ? entry.key.value : null;
  return propertyName(entry.key);
}

function styleProps(node: t.ObjectExpression): Map<string, StylePropInfo> {
  const props = new Map<string, StylePropInfo>();
  for (const entry of node.properties) {
    const key = entryKey(entry);
    if (!key) continue;
    const valueNode = entry.type === 'ObjectProperty' ? entry.value : entry;
    props.set(key, { key, valueNode, literal: literalValue(valueNode) });
  }
  return props;
}

// Every style of every StyleSheet.create call. A style is keyed by its name, or
// by `sheet.name` when several sheets in the file have a style of that name.
function findStyleObjects(program: t.Program): Map<string, StyleObjectInfo> {
  const sheetNames = new Map<t.Node, string>();
  const found: Array<Omit<StyleObjectInfo, 'key'> & { call: t.Node }> = [];
  walk(program, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      const init = unwrapExpression(node.init);
      if (init) sheetNames.set(init, node.id.name);
      return;
    }
    if (node.type !== 'CallExpression' || !isStyleSheetCreate(node)) return;
    const arg = node.arguments[0];
    if (!arg || arg.type !== 'ObjectExpression') return;
    for (const property of arg.properties) {
      if (property.type !== 'ObjectProperty' || property.computed) continue;
      const name = propertyName(property.key);
      if (!name || property.value.type !== 'ObjectExpression') continue;
      found.push({
        name,
        call: node,
        sheet: sheetNames.get(node) ?? null,
        node: property.value,
        props: styleProps(property.value),
      });
    }
  });
  const callsByName = new Map<string, Set<t.Node>>();
  for (const { name, call } of found) {
    callsByName.set(name, (callsByName.get(name) ?? new Set()).add(call));
  }
  const styles = new Map<string, StyleObjectInfo>();
  for (const { call: _call, ...style } of found) {
    const shared = callsByName.get(style.name)!.size > 1;
    if (shared && !style.sheet) continue;
    const key = shared ? `${style.sheet}.${style.name}` : style.name;
    styles.set(key, { ...style, key });
  }
  return styles;
}

type StyleReference = { sheet: string; name: string };

function styleReference(expression: t.Node | null | undefined): StyleReference | null {
  if (!expression) return null;
  if (
    expression.type === 'MemberExpression' &&
    !expression.computed &&
    expression.object.type === 'Identifier' &&
    expression.property.type === 'Identifier'
  ) {
    return { sheet: expression.object.name, name: expression.property.name };
  }
  if (expression.type === 'ArrayExpression') {
    for (const element of expression.elements) {
      if (!element || element.type === 'SpreadElement') continue;
      const reference = styleReference(element);
      if (reference) return reference;
    }
  }
  return null;
}

function styleReferenceOf(element: t.JSXElement): StyleReference | null {
  for (const attribute of element.openingElement.attributes) {
    if (attribute.type !== 'JSXAttribute') continue;
    if (attribute.name.type !== 'JSXIdentifier' || attribute.name.name !== 'style') continue;
    if (attribute.value?.type === 'JSXExpressionContainer') {
      return styleReference(attribute.value.expression);
    }
  }
  return null;
}

function referencedStyle(
  styles: Map<string, StyleObjectInfo>,
  reference: StyleReference | null,
): StyleObjectInfo | null {
  if (!reference) return null;
  const named = [...styles.values()].filter((style) => style.name === reference.name);
  return (
    named.find((style) => style.sheet === reference.sheet) ??
    named.find((style) => style.sheet === null) ??
    null
  );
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
      const target = { styleName: style.key, property: prop.key };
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
        id: `${role}:${style.key}.${prop.key}`,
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
  if (!prop) return { styleName: style.key, property, value: null, literal: true };
  if (typeof prop.literal === 'number') {
    return { styleName: style.key, property, value: prop.literal, literal: true };
  }
  if (tokenContext && bindings) {
    const expr = tokenExpressionFromNode(prop.valueNode, tokenContext, bindings);
    if (expr && tokenContext.expressions.has(expr)) {
      const token = tokenDisplayForContext(tokenContext, expr);
      if (token && typeof token.value === 'number') {
        return {
          styleName: style.key,
          property,
          value: token.value,
          literal: false,
          token: expr,
        };
      }
    }
  }
  return {
    styleName: style.key,
    property,
    value: null,
    literal: prop.literal !== null,
  };
}

function shadowControl(style: StyleObjectInfo): ShadowControl {
  const prop = style.props.get('boxShadow');
  if (!prop) return { styleName: style.key, property: 'boxShadow', value: false, literal: true };
  const literal = typeof prop.literal === 'string';
  return {
    styleName: style.key,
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
  const styleName = styleReferenceOf(element)?.name;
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
  const rootStyle = rootElement ? referencedStyle(styles, styleReferenceOf(rootElement)) : null;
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

function formatLiteral(value: string | number, quote: "'" | '"' = "'"): string {
  if (typeof value === 'number') return String(value);
  const escaped = value.replace(/\\/g, '\\\\').replaceAll(quote, `\\${quote}`).replace(/\n/g, '\\n');
  return `${quote}${escaped}${quote}`;
}

function isBlank(text: string): boolean {
  return text.trim() === '';
}

function insertAfterEntry(
  source: string,
  object: t.ObjectExpression,
  index: number,
  property: string,
): TextEdit[] {
  const entry = object.properties[index];
  const start = entry.start!;
  const end = entry.end!;
  const comma = commaBetween(source, end, object.properties[index + 1]?.start ?? object.end! - 1);
  const after = comma === -1 ? end : comma + 1;
  const indent = source.slice(lineStartAt(source, start), start);
  const lineEnd = lineEndAt(source, after);
  if (isBlank(indent) && lineEnd < object.end! && isBlankOrComment(source.slice(after, lineEnd))) {
    return comma === -1
      ? [
          { at: end, end, text: ',' },
          { at: lineEnd, end: lineEnd, text: `\n${indent}${property}` },
        ]
      : [{ at: lineEnd, end: lineEnd, text: `\n${indent}${property},` }];
  }
  return [{ at: after, end: after, text: comma === -1 ? `, ${property}` : ` ${property},` }];
}

function insertIntoEmpty(source: string, object: t.ObjectExpression, property: string): TextEdit[] {
  const start = object.start!;
  const close = object.end! - 1;
  const indent = /^[ \t]*/.exec(source.slice(lineStartAt(source, start)))![0];
  if (isBlank(source.slice(start + 1, close))) {
    return [{ at: start + 1, end: close, text: `\n${indent}  ${property},\n${indent}` }];
  }
  const closeLine = lineStartAt(source, close);
  return isBlank(source.slice(closeLine, close))
    ? [{ at: closeLine, end: closeLine, text: `${indent}  ${property},\n` }]
    : [{ at: close, end: close, text: `${property} ` }];
}

// Before the comments that belong to the first entry, but after a comment that
// sits beside the opening brace.
function insertFirst(source: string, object: t.ObjectExpression, property: string): TextEdit[] {
  const [first] = object.properties;
  const ownsLine = (position: number) => isBlank(source.slice(lineStartAt(source, position), position));
  const anchors = [...(first.leadingComments ?? []).map((comment) => comment.start!), first.start!].sort(
    (a, b) => a - b,
  );
  const anchor = ownsLine(first.start!) ? anchors.find(ownsLine)! : anchors[0];
  if (!ownsLine(anchor)) return [{ at: anchor, end: anchor, text: `${property}, ` }];
  const at = lineStartAt(source, anchor);
  return [{ at, end: at, text: `${source.slice(at, anchor)}${property},\n` }];
}

function addProperty(source: string, object: t.ObjectExpression, property: string): string {
  if (object.properties.length === 0) {
    return applyTextEdits(source, insertIntoEmpty(source, object, property));
  }
  const lastUnknown = object.properties.map(entryKey).lastIndexOf(null);
  return applyTextEdits(
    source,
    lastUnknown === -1
      ? insertFirst(source, object, property)
      : insertAfterEntry(source, object, lastUnknown, property),
  );
}

function topLevelObject(program: t.Program, name: string): t.ObjectExpression | null {
  for (const statement of program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== 'Identifier' || declarator.id.name !== name) continue;
      const init = unwrapExpression(declarator.init);
      return init?.type === 'ObjectExpression' ? init : null;
    }
  }
  return null;
}

function isOverriddenBySpread(program: t.Program, object: t.ObjectExpression, property: string): boolean {
  const index = object.properties.map(entryKey).lastIndexOf(property);
  return object.properties.slice(index + 1).some((entry) => {
    if (entry.type !== 'SpreadElement' || entry.argument.type !== 'Identifier') return false;
    const spread = topLevelObject(program, entry.argument.name);
    return spread !== null && styleProps(spread).has(property);
  });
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
  const formatted =
    isTokenValue && tokenContext
      ? localTokenExpression(source, change.value as string, tokenContext)
      : formatLiteral(change.value);
  if (formatted === null) {
    const [root] = (change.value as string).split(/[.[]/);
    return { ok: false, reason: `${root} already has another meaning in this file` };
  }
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
    if (isOverriddenBySpread(program, style.node, change.property)) {
      return { ok: false, reason: `${change.property} is overridden by the spread after it` };
    }
    if (node.start == null || node.end == null) {
      return { ok: false, reason: 'missing source positions' };
    }
    const replacement =
      isString && !isTokenValue && source[node.start] === '"' ? formatLiteral(change.value, '"') : formatted;
    return finish(source.slice(0, node.start) + replacement + source.slice(node.end));
  }
  return finish(addProperty(source, style.node, `${change.property}: ${formatted}`));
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

function removeEntry(source: string, object: t.ObjectExpression, index: number): TextEdit {
  const entry = object.properties[index];
  const comma = commaBetween(source, entry.end!, object.properties[index + 1]?.start ?? object.end! - 1);
  const after = comma === -1 ? entry.end! : comma + 1;
  const lineStart = lineStartAt(source, entry.start!);
  const lineEnd = lineEndAt(source, after);
  if (isBlank(source.slice(lineStart, entry.start!)) && isBlank(source.slice(after, lineEnd))) {
    return { at: lineStart, end: source.indexOf('\n', lineEnd) + 1 || source.length, text: '' };
  }
  const gap = /^[ \t]*/.exec(source.slice(after))![0].length;
  return { at: entry.start!, end: after + gap, text: '' };
}

function repeatedKeys(object: t.ObjectExpression): Map<string, number[]> {
  const indexes = new Map<string, number[]>();
  object.properties.forEach((entry, index) => {
    const key = entryKey(entry);
    if (key) indexes.set(key, [...(indexes.get(key) ?? []), index]);
  });
  return new Map([...indexes].filter(([, positions]) => positions.length > 1));
}

// A model reply can add a key next to the one it was asked to change. Keeps the
// last entry of each such key, with the requested value when one was requested.
export function mergeDuplicateStyleKeys(
  source: string,
  original: string,
  changes: readonly AdjustChange[],
): string {
  let styles: Map<string, StyleObjectInfo>;
  let originalStyles: Map<string, StyleObjectInfo>;
  try {
    styles = findStyleObjects(parseSource(source));
    originalStyles = findStyleObjects(parseSource(original));
  } catch {
    return source;
  }
  const edits: TextEdit[] = [];
  for (const { key: styleName, node } of styles.values()) {
    const before = originalStyles.get(styleName);
    const alreadyRepeated = before ? repeatedKeys(before.node) : new Map<string, number[]>();
    for (const [property, indexes] of repeatedKeys(node)) {
      if (alreadyRepeated.has(property)) continue;
      const entries = indexes.map((index) => node.properties[index]);
      if (!entries.every((entry) => entry.type === 'ObjectProperty')) continue;
      const last = entries[entries.length - 1].value;
      const requested = changes
        .filter((change): change is StyleChange => change.kind === 'style')
        .filter((change) => change.styleName === styleName && change.property === property)
        .at(-1)?.value;
      const wanted = entries.find(
        ({ value }) =>
          requested !== undefined &&
          (literalValue(value) === requested || source.slice(value.start!, value.end!) === requested),
      )?.value;
      edits.push(...indexes.slice(0, -1).map((index) => removeEntry(source, node, index)));
      if (wanted && wanted !== last) {
        edits.push({ at: last.start!, end: last.end!, text: source.slice(wanted.start!, wanted.end!) });
      }
    }
  }
  return applyTextEdits(source, edits);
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
    const style = change.styleName.includes('.') ? change.styleName : `styles.${change.styleName}`;
    return `${style}.${change.property} = ${value}`;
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
