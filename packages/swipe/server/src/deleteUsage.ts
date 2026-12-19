import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from '@babel/parser';
import type * as t from '@babel/types';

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

export function removeComponentUsages(source: string, name: string): DeleteResult {
  let file: t.File;
  try {
    file = parse(source, PARSE_OPTIONS) as t.File;
  } catch (error) {
    return { ok: false, reason: `parse: ${(error as Error).message}` };
  }
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const visit = (node: t.Node | null | undefined, parent: t.Node | null, key: string | null) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'JSXElement' && jsxElementName(node) === name) {
      if (node.start == null || node.end == null) return;
      const inJsxChildren =
        parent !== null &&
        (parent.type === 'JSXElement' || parent.type === 'JSXFragment') &&
        key === 'children';
      edits.push({ start: node.start, end: node.end, replacement: inJsxChildren ? '' : 'null' });
      return;
    }
    for (const childKey of Object.keys(node)) {
      if (childKey === 'loc' || childKey === 'start' || childKey === 'end') continue;
      const value = (node as unknown as Record<string, unknown>)[childKey];
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child === 'object' && 'type' in child) {
            visit(child as t.Node, node, childKey);
          }
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        visit(value as t.Node, node, childKey);
      }
    }
  };
  visit(file.program, null, null);
  if (edits.length === 0) return { ok: false, reason: `${name} is not rendered in this file` };
  let output = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  try {
    parse(output, PARSE_OPTIONS);
  } catch (error) {
    return { ok: false, reason: `result does not parse: ${(error as Error).message}` };
  }
  return { ok: true, source: output, removed: edits.length };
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
