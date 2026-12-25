import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import { applyTextEdits, lineRemoval, type TextEdit } from './sourceText';

export type DeleteResult = { ok: true; source: string } | { ok: false; reason: string };

export type JsxUsage = { name: string; start: number };

const PARSE_OPTIONS: Parameters<typeof parse>[1] = {
  sourceType: 'module',
  plugins: ['jsx', 'typescript'],
};

export function parseSource(source: string): t.Program {
  return parse(source, PARSE_OPTIONS).program;
}

function jsxElementName(node: t.JSXElement): string | null {
  const name = node.openingElement.name;
  return name.type === 'JSXIdentifier' ? name.name : null;
}

type VisitedNode = { node: t.Node; parent: t.Node | null; key: string | null };

// Visits every node until `visit` returns false for one, which skips what is inside it.
function walk(visited: VisitedNode, visit: (visited: VisitedNode) => boolean): void {
  if (!visit(visited)) return;
  const { node } = visited;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key.endsWith('Comments')) continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child === 'object' && 'type' in child) walk({ node: child as t.Node, parent: node, key }, visit);
    }
  }
}

// `return<Card />` has no space of its own to keep the two words apart.
function nullEdit(source: string, at: number, end: number): TextEdit {
  const before = /[\w$]/.test(source.charAt(at - 1)) ? ' ' : '';
  const after = /[\w$]/.test(source.charAt(end)) ? ' ' : '';
  return { at, end, text: `${before}null${after}` };
}

function jsxElements(program: t.Program): Array<VisitedNode & { node: t.JSXElement }> {
  const elements: Array<VisitedNode & { node: t.JSXElement }> = [];
  walk({ node: program, parent: null, key: null }, (visited) => {
    const { node } = visited;
    if (node.type === 'JSXElement') elements.push({ ...visited, node });
    return true;
  });
  return elements;
}

export function usagesOf(program: t.Program, name: string): JsxUsage[] {
  return jsxElements(program)
    .filter(({ node }) => jsxElementName(node) === name)
    .map(({ node }) => ({ name, start: node.start! }));
}

// The name of the element that starts there: '' when it is not a plain name,
// null when no element starts there.
export function jsxNameAt(program: t.Program, start: number): string | null {
  const element = jsxElements(program).find(({ node }) => node.start === start);
  return element ? (jsxElementName(element.node) ?? '') : null;
}

function usageEdit(source: string, program: t.Program, { name, start }: JsxUsage): TextEdit | null {
  const element = jsxElements(program).find(({ node }) => node.start === start && jsxElementName(node) === name);
  if (!element) return null;
  const { node, parent, key } = element;
  const inJsxChildren = (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment') && key === 'children';
  return inJsxChildren ? lineRemoval(source, node.start!, node.end!) : nullEdit(source, node.start!, node.end!);
}

const NAME_ONLY_KEYS: ReadonlySet<string> = new Set(['exported', 'key', 'property', 'right']);
const NAME_ONLY_PARENTS: ReadonlySet<string> = new Set([
  'ClassMethod', 'ClassProperty', 'ExportSpecifier', 'JSXMemberExpression', 'MemberExpression', 'ObjectMethod',
  'ObjectProperty', 'OptionalMemberExpression', 'TSMethodSignature', 'TSPropertySignature', 'TSQualifiedName',
]);

// `map.Card`, `{ Card: 1 }` and `<Row Card />` name something else.
function isNameOnly({ parent, key }: VisitedNode): boolean {
  if (parent?.type === 'JSXAttribute') return true;
  return (
    parent !== null &&
    key !== null &&
    NAME_ONLY_KEYS.has(key) &&
    NAME_ONLY_PARENTS.has(parent.type) &&
    !('computed' in parent && parent.computed)
  );
}

export function isReferenced(within: t.Node, name: string): boolean {
  let referenced = false;
  walk({ node: within, parent: null, key: null }, (visited) => {
    const { node } = visited;
    if (node.type === 'ImportDeclaration') return false;
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && node.name === name && !isNameOnly(visited)) {
      referenced = true;
    }
    return !referenced;
  });
  return referenced;
}

function removeNamed(source: string, named: readonly t.ImportSpecifier[], index: number): TextEdit {
  const { start, end } = named[index];
  const comma = /^\s*,/.exec(source.slice(end!))?.[0].length ?? 0;
  const line = lineRemoval(source, start!, end! + comma);
  if (line.at !== start) return line;
  const next = named[index + 1];
  return next
    ? { at: start!, end: next.start!, text: '' }
    : { at: named[index - 1].end!, end: end!, text: '' };
}

// Removes one name from an import, and the whole import when it was the only one.
function importEdit(source: string, declaration: t.ImportDeclaration, name: string): TextEdit | null {
  const { specifiers } = declaration;
  const removed = specifiers.find(({ local }) => local.name === name);
  if (!removed) return null;
  if (specifiers.length === 1) return lineRemoval(source, declaration.start!, declaration.end!);
  if (removed.type === 'ImportDefaultSpecifier') {
    const rest = specifiers[1].type === 'ImportSpecifier' ? source.indexOf('{', removed.end!) : specifiers[1].start!;
    return { at: removed.start!, end: rest, text: '' };
  }
  const named = specifiers.filter((specifier) => specifier.type === 'ImportSpecifier');
  if (removed.type === 'ImportSpecifier' && named.length > 1) return removeNamed(source, named, named.indexOf(removed));
  const end = removed.type === 'ImportSpecifier' ? source.lastIndexOf('}', declaration.source.start!) + 1 : removed.end!;
  return { at: specifiers[0].end!, end, text: '' };
}

function removeUnusedImport(source: string, name: string): string {
  const program = parseSource(source);
  if (isReferenced(program, name)) return source;
  const edits = program.body.flatMap((statement) => {
    const edit = statement.type === 'ImportDeclaration' ? importEdit(source, statement, name) : null;
    return edit ? [edit] : [];
  });
  return applyTextEdits(source, edits);
}

export function removeUsage(source: string, usage: JsxUsage): DeleteResult {
  const { name } = usage;
  let program: t.Program;
  try {
    program = parseSource(source);
  } catch (error) {
    return { ok: false, reason: `parse: ${(error as Error).message}` };
  }
  const edit = usageEdit(source, program, usage);
  if (!edit) return { ok: false, reason: `${name} is not rendered there` };
  try {
    const output = removeUnusedImport(applyTextEdits(source, [edit]), name);
    parseSource(output);
    return { ok: true, source: output };
  } catch (error) {
    const reason = `Removing <${name}> would leave code that does not parse, so nothing was changed: ${(error as Error).message}`;
    return { ok: false, reason };
  }
}
