import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import { applyTextEdits, lineRemoval, type TextEdit } from './sourceText';

export type DeleteResult =
  | { ok: true; source: string; removed: number }
  | { ok: false; reason: string };

const PARSE_OPTIONS: Parameters<typeof parse>[1] = {
  sourceType: 'module',
  plugins: ['jsx', 'typescript'],
};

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

function usageEdits(source: string, program: t.Program, name: string): TextEdit[] {
  const edits: TextEdit[] = [];
  walk({ node: program, parent: null, key: null }, ({ node, parent, key }) => {
    if (node.type !== 'JSXElement' || jsxElementName(node) !== name) return true;
    const inJsxChildren = (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment') && key === 'children';
    edits.push(
      inJsxChildren ? lineRemoval(source, node.start!, node.end!) : { at: node.start!, end: node.end!, text: 'null' },
    );
    return false;
  });
  return edits;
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

function isReferenced(program: t.Program, name: string): boolean {
  let referenced = false;
  walk({ node: program, parent: null, key: null }, (visited) => {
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
  const { program } = parse(source, PARSE_OPTIONS);
  if (isReferenced(program, name)) return source;
  const edits = program.body.flatMap((statement) => {
    const edit = statement.type === 'ImportDeclaration' ? importEdit(source, statement, name) : null;
    return edit ? [edit] : [];
  });
  return applyTextEdits(source, edits);
}

export function removeComponentUsages(source: string, name: string): DeleteResult {
  let program: t.Program;
  try {
    program = parse(source, PARSE_OPTIONS).program;
  } catch (error) {
    return { ok: false, reason: `parse: ${(error as Error).message}` };
  }
  const edits = usageEdits(source, program, name);
  if (edits.length === 0) return { ok: false, reason: `${name} is not rendered in this file` };
  try {
    const output = removeUnusedImport(applyTextEdits(source, edits), name);
    parse(output, PARSE_OPTIONS);
    return { ok: true, source: output, removed: edits.length };
  } catch (error) {
    return { ok: false, reason: `result does not parse: ${(error as Error).message}` };
  }
}

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.expo', 'ios', 'android', 'assets']);

async function sourceFiles(dir: string): Promise<string[]> {
  let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...(await sourceFiles(join(dir, entry.name))));
    } else if (entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name)) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

export async function findUsageFile(
  root: string,
  relativeFile: string,
  name: string,
): Promise<string | null> {
  const target = resolve(root, relativeFile);
  const files = await sourceFiles(resolve(root, 'src'));
  for (const file of files) {
    if (resolve(file) === target) continue;
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    if (!source.includes(`<${name}`)) continue;
    const result = removeComponentUsages(source, name);
    if (!result.ok) continue;
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)]
      .map((match) => match[1])
      .filter((specifier) => specifier.startsWith('.'));
    const importsComponent = specifiers.some((specifier) => {
      const base = resolve(dirname(file), specifier);
      return ['.tsx', '.ts', '/index.tsx', '/index.ts', ''].some(
        (ext) => resolve(`${base}${ext}`) === target,
      );
    });
    if (importsComponent) return relative(root, file);
  }
  return null;
}
