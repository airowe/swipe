import { posix } from 'node:path';
import type * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';
import { insertJsx, type InsertPlacement, type InsertProps } from '../../shared/insertProps';
import { checkModuleContract, findComponentNode, parseProgram } from './extract';

export type InsertComponentInput = {
  parentSource: string;
  parentName: string;
  childName: string;
  importPath: string;
  placement?: InsertPlacement;
  props?: InsertProps;
};

export type InsertComponentResult = { ok: true; source: string } | { ok: false; reason: string };

const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;

export function relativeImportPath(fromFile: string, toFile: string): string {
  const relativePath = posix.relative(posix.dirname(fromFile), toFile).replace(/\.tsx?$/, '');
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
}

export function componentNameForFile(relativeFile: string): string {
  const name = posix.basename(relativeFile).replace(/\.[^.]*$/, '');
  if (!COMPONENT_NAME.test(name)) {
    throw new Error(`invalid component file name: ${relativeFile} (use PascalCase, for example PromoBanner.tsx)`);
  }
  return name;
}

function isFunctionNode(node: t.Node): node is t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

function topLevelDeclaration(program: t.Program, name: string): t.Node | null {
  for (const statement of program.body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : statement;
    if (!declaration) continue;
    if (
      (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') &&
      declaration.id?.name === name
    ) {
      return declaration;
    }
    if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === 'Identifier' && declarator.id.name === name) return declarator.init ?? declarator;
      }
    }
  }
  return null;
}

// Follows memo()/forwardRef() wrappers and identifiers to the component function.
function componentFunction(
  program: t.Program,
  node: t.Node | null,
  seen: Set<string> = new Set(),
): t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression | string {
  if (!node) return 'not found';
  if (isFunctionNode(node)) return node;
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return 'class components are not supported';
  if (node.type === 'CallExpression') {
    const [first] = node.arguments;
    return first ? componentFunction(program, first, seen) : 'not a function component';
  }
  if (node.type === 'Identifier') {
    if (seen.has(node.name)) return 'not a function component';
    seen.add(node.name);
    return componentFunction(program, topLevelDeclaration(program, node.name), seen);
  }
  return 'not a function component';
}

function collectReturns(node: t.Node, found: t.ReturnStatement[]): void {
  if (node.type === 'ReturnStatement') found.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key.endsWith('Comments')) continue;
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (typeof child !== 'object' || child === null || typeof (child as t.Node).type !== 'string') continue;
      const childNode = child as t.Node;
      if (isFunctionNode(childNode) || childNode.type === 'ObjectMethod' || childNode.type === 'ClassMethod') continue;
      collectReturns(childNode, found);
    }
  }
}

function rootJsx(
  fn: t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression,
  name: string,
): t.JSXElement | t.JSXFragment | string {
  let argument: t.Node | null | undefined;
  if (fn.body.type === 'BlockStatement') {
    const returns: t.ReturnStatement[] = [];
    for (const statement of fn.body.body) collectReturns(statement, returns);
    if (returns.length !== 1) return `${name} must have exactly one return statement (found ${returns.length})`;
    if (!fn.body.body.includes(returns[0])) return `the return in ${name} must be at the top level of the function`;
    argument = returns[0].argument;
  } else {
    argument = fn.body;
  }
  if (!argument) return `${name} does not return a JSX element`;
  if (argument.type === 'JSXElement' || argument.type === 'JSXFragment') return argument;
  if (argument.type === 'ConditionalExpression' || argument.type === 'LogicalExpression') {
    return `${name} returns conditional JSX; insert needs a single root element`;
  }
  return `${name} does not return a JSX element`;
}

function lineStart(source: string, position: number): number {
  return source.lastIndexOf('\n', position - 1) + 1;
}

export function indentBefore(source: string, position: number): string | null {
  const prefix = source.slice(lineStart(source, position), position);
  return /^[ \t]*$/.test(prefix) ? prefix : null;
}


export type JsxRoot = t.JSXElement | t.JSXFragment;

export type Edit = { at: number; end: number; text: string };

export type InsertJsxInput = {
  source: string;
  componentName: string;
  jsx: string;
  importName: string;
  importSource: string;
  // Add component turns `<View />` into `<View>…</View>`; the home link does not.
  expandSelfClosing?: boolean;
  placement?: InsertPlacement;
  fileLabel?: string;
};

// React Native elements that render no children: adding one inside them is
// ignored at best and a runtime error at worst. ImageBackground, Pressable and
// friends do take children and are not listed.
const LEAF_ELEMENTS: ReadonlySet<string> = new Set([
  'ActivityIndicator',
  'Button',
  'FlatList',
  'Image',
  'RefreshControl',
  'SectionList',
  'Slider',
  'StatusBar',
  'Switch',
  'TextInput',
  'VirtualizedList',
]);

export function jsxTagName(source: string, element: t.JSXElement): string {
  const name = element.openingElement.name;
  return source.slice(name.start!, name.end!);
}

function leafRootProblem(source: string, root: JsxRoot, componentName: string): string | null {
  if (root.type !== 'JSXElement') return null;
  const tag = jsxTagName(source, root);
  const lastSegment = tag.split('.').pop() ?? tag;
  if (!LEAF_ELEMENTS.has(lastSegment)) return null;
  return `${componentName} returns <${tag}>, which cannot hold children; insert needs a container root such as <View>`;
}

export function componentRootJsx(program: t.Program, componentName: string): JsxRoot | string {
  const node = findComponentNode(program, componentName);
  if (!node) return `component ${componentName} is not exported from its file`;
  const fn = componentFunction(program, node);
  if (typeof fn === 'string') return `${componentName}: ${fn}`;
  return rootJsx(fn, componentName);
}

function isBlankText(node: t.Node): boolean {
  return node.type === 'JSXText' && node.value.trim() === '';
}

// Puts the JSX on its own line before `anchor`, indented like `anchor`, or
// right at `anchor` when it shares a line with other code.
function lineEditBefore(source: string, anchor: number, jsx: string, indent: string | null): Edit {
  if (indent === null) return { at: anchor, end: anchor, text: jsx };
  const at = lineStart(source, anchor);
  return { at, end: at, text: `${indent}${jsx}\n` };
}

function childEdit(
  source: string,
  root: JsxRoot,
  jsx: string,
  componentName: string,
  expandSelfClosing: boolean,
  placement: InsertPlacement,
): Edit | string {
  if (root.type === 'JSXElement' && root.openingElement.selfClosing) {
    const opening = root.openingElement;
    const tagName = jsxTagName(source, root);
    if (!expandSelfClosing) {
      return `${componentName} returns a self-closing <${tagName} />; there is no child list to add to`;
    }
    const openingText = source.slice(opening.start!, opening.end!).replace(/\s*\/>$/, '>');
    return { at: opening.start!, end: opening.end!, text: `${openingText}${jsx}</${tagName}>` };
  }
  const children = root.children.filter((node) => !isBlankText(node));
  if (placement === 'start' && children.length > 0) {
    const firstStart = children[0].start!;
    const indent = indentBefore(source, firstStart);
    if (indent !== null) return lineEditBefore(source, firstStart, jsx, indent);
    const opening = root.type === 'JSXElement' ? root.openingElement : root.openingFragment;
    return { at: opening.end!, end: opening.end!, text: jsx };
  }
  const closing = root.type === 'JSXElement' ? root.closingElement : root.closingFragment;
  const closingStart = closing!.start!;
  const closingIndent = indentBefore(source, closingStart);
  if (closingIndent === null) return { at: closingStart, end: closingStart, text: jsx };
  const lastChild = children[children.length - 1];
  const lastIndent = lastChild ? indentBefore(source, lastChild.start!) : null;
  return lineEditBefore(source, closingStart, jsx, lastIndent ?? `${closingIndent}  `);
}

// Returns null when the same binding is already imported.
export function importEdit(
  program: t.Program,
  binding: { name: string; source: string },
  fileLabel = 'the parent file',
): Edit | null | string {
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.local.name !== binding.name) continue;
      const importedName =
        specifier.type === 'ImportSpecifier'
          ? specifier.imported.type === 'Identifier'
            ? specifier.imported.name
            : specifier.imported.value
          : null;
      if (statement.source.value === binding.source && importedName === binding.name) return null;
      return `${binding.name} is already imported from ${statement.source.value}`;
    }
  }
  if (topLevelDeclaration(program, binding.name)) return `${binding.name} is already declared in ${fileLabel}`;
  const line = `import { ${binding.name} } from '${binding.source}';`;
  const imports = program.body.filter((statement) => statement.type === 'ImportDeclaration');
  const last = imports[imports.length - 1];
  if (!last) return { at: 0, end: 0, text: `${line}\n` };
  return { at: last.end!, end: last.end!, text: `\n${line}` };
}

export function applyEdits(source: string, edits: Edit[]): string {
  return [...edits]
    .sort((a, b) => b.at - a.at)
    .reduce((text, edit) => `${text.slice(0, edit.at)}${edit.text}${text.slice(edit.end)}`, source);
}

// The edit may only add JSX and an import: the file must still parse, keep its
// exports and keep the component's hook calls in the same order.
export function checkEditedSource(
  original: { source: string; program: t.Program },
  edited: string,
  componentName: string,
): string | null {
  let result: t.Program;
  try {
    result = parseProgram(edited);
  } catch (error) {
    return `the edited file does not parse: ${(error as Error).message}`;
  }
  const contract = checkModuleContract(result, original.program, componentName);
  if (contract) return contract;
  if (hookSignature(edited) !== hookSignature(original.source)) return 'the edit changed the hook signature';
  return null;
}

export function insertJsxIntoComponent(input: InsertJsxInput): InsertComponentResult {
  const fail = (reason: string): InsertComponentResult => ({ ok: false, reason });
  let program: t.Program;
  try {
    program = parseProgram(input.source);
  } catch (error) {
    return fail(`could not parse ${input.componentName}'s file: ${(error as Error).message}`);
  }
  const root = componentRootJsx(program, input.componentName);
  if (typeof root === 'string') return fail(root);
  const leaf = leafRootProblem(input.source, root, input.componentName);
  if (leaf) return fail(leaf);
  const imported = importEdit(program, { name: input.importName, source: input.importSource }, input.fileLabel);
  if (typeof imported === 'string') return fail(imported);
  const child = childEdit(
    input.source,
    root,
    input.jsx,
    input.componentName,
    input.expandSelfClosing ?? true,
    input.placement ?? 'end',
  );
  if (typeof child === 'string') return fail(child);
  const source = applyEdits(input.source, [child, ...(imported ? [imported] : [])]);
  const problem = checkEditedSource({ source: input.source, program }, source, input.componentName);
  return problem ? fail(problem) : { ok: true, source };
}

export function insertComponentIntoParent(input: InsertComponentInput): InsertComponentResult {
  if (!COMPONENT_NAME.test(input.childName)) return { ok: false, reason: `invalid component name: ${input.childName}` };
  return insertJsxIntoComponent({
    source: input.parentSource,
    componentName: input.parentName,
    jsx: insertJsx(input.childName, input.props),
    importName: input.childName,
    importSource: input.importPath,
    ...(input.placement ? { placement: input.placement } : {}),
  });
}
