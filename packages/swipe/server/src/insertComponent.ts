import { posix } from 'node:path';
import type * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';
import { checkModuleContract, findComponentNode, parseProgram } from './extract';

export type InsertComponentInput = {
  parentSource: string;
  parentName: string;
  childName: string;
  importPath: string;
};

export type InsertComponentResult = { ok: true; source: string } | { ok: false; reason: string };

type Edit = { at: number; end: number; text: string };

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

function indentBefore(source: string, position: number): string | null {
  const prefix = source.slice(lineStart(source, position), position);
  return /^[ \t]*$/.test(prefix) ? prefix : null;
}

function childEdit(source: string, root: t.JSXElement | t.JSXFragment, childName: string): Edit {
  const child = `<${childName} />`;
  if (root.type === 'JSXElement' && root.openingElement.selfClosing) {
    const opening = root.openingElement;
    const openingText = source.slice(opening.start!, opening.end!).replace(/\s*\/>$/, '>');
    const tagName = source.slice(opening.name.start!, opening.name.end!);
    return { at: opening.start!, end: opening.end!, text: `${openingText}${child}</${tagName}>` };
  }
  const closing = root.type === 'JSXElement' ? root.closingElement : root.closingFragment;
  const closingStart = closing!.start!;
  const closingIndent = indentBefore(source, closingStart);
  if (closingIndent === null) return { at: closingStart, end: closingStart, text: child };
  const lastChild = [...root.children]
    .reverse()
    .find((node) => node.type !== 'JSXText' || node.value.trim() !== '');
  const lastIndent = lastChild ? indentBefore(source, lastChild.start!) : null;
  const indent = lastIndent ?? `${closingIndent}  `;
  const at = lineStart(source, closingStart);
  return { at, end: at, text: `${indent}${child}\n` };
}

function importEdit(program: t.Program, input: InsertComponentInput): Edit | null | string {
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.local.name !== input.childName) continue;
      const importedName =
        specifier.type === 'ImportSpecifier'
          ? specifier.imported.type === 'Identifier'
            ? specifier.imported.name
            : specifier.imported.value
          : null;
      if (statement.source.value === input.importPath && importedName === input.childName) return null;
      return `${input.childName} is already imported from ${statement.source.value}`;
    }
  }
  if (topLevelDeclaration(program, input.childName)) return `${input.childName} is already declared in the parent file`;
  const line = `import { ${input.childName} } from '${input.importPath}';`;
  const imports = program.body.filter((statement) => statement.type === 'ImportDeclaration');
  const last = imports[imports.length - 1];
  if (!last) return { at: 0, end: 0, text: `${line}\n` };
  return { at: last.end!, end: last.end!, text: `\n${line}` };
}

function applyEdits(source: string, edits: Edit[]): string {
  return [...edits]
    .sort((a, b) => b.at - a.at)
    .reduce((text, edit) => `${text.slice(0, edit.at)}${edit.text}${text.slice(edit.end)}`, source);
}

export function insertComponentIntoParent(input: InsertComponentInput): InsertComponentResult {
  const fail = (reason: string): InsertComponentResult => ({ ok: false, reason });
  if (!COMPONENT_NAME.test(input.childName)) return fail(`invalid component name: ${input.childName}`);
  let program: t.Program;
  try {
    program = parseProgram(input.parentSource);
  } catch (error) {
    return fail(`could not parse ${input.parentName}'s file: ${(error as Error).message}`);
  }
  const node = findComponentNode(program, input.parentName);
  if (!node) return fail(`component ${input.parentName} is not exported from its file`);
  const fn = componentFunction(program, node);
  if (typeof fn === 'string') return fail(`${input.parentName}: ${fn}`);
  const root = rootJsx(fn, input.parentName);
  if (typeof root === 'string') return fail(root);
  const imported = importEdit(program, input);
  if (typeof imported === 'string') return fail(imported);
  const edits = [childEdit(input.parentSource, root, input.childName), ...(imported ? [imported] : [])];
  const source = applyEdits(input.parentSource, edits);

  let result: t.Program;
  try {
    result = parseProgram(source);
  } catch (error) {
    return fail(`the edited file does not parse: ${(error as Error).message}`);
  }
  const contract = checkModuleContract(result, program, input.parentName);
  if (contract) return fail(contract);
  if (hookSignature(source) !== hookSignature(input.parentSource)) {
    return fail('the edit changed the hook signature');
  }
  return { ok: true, source };
}
