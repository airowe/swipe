import { readdir, readFile } from 'node:fs/promises';
import { basename, extname, join, relative, sep } from 'node:path';
import { parse } from '@babel/parser';
import type * as t from '@babel/types';

export type FoundFile = {
  relativeFile: string;
  source: string;
};

export type FoundLayout = FoundFile & {
  name: string;
};

export type AppFilesInspection = {
  theme: FoundFile | null;
  layout: FoundLayout | null;
};

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.expo',
  '.swipe',
  'dist',
  'build',
  'ios',
  'android',
  'assets',
  'coverage',
]);
const THEME_NAME = /(theme|colors|colours|palette)/i;
const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b/;
const LAYOUT_SCORES: Array<{ pattern: RegExp; score: number }> = [
  { pattern: /^_layout$/, score: 0 },
  { pattern: /^RootLayout$/, score: 1 },
  { pattern: /^App$/, score: 2 },
];

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

async function listSourceFiles(root: string, dir = root, depth = 0): Promise<string[]> {
  if (depth > 8) return [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...(await listSourceFiles(root, full, depth + 1)));
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SOURCE_EXTENSIONS.has(extname(entry.name))) continue;
    if (entry.name.endsWith('.d.ts') || /\.(spec|test)\./.test(entry.name)) continue;
    files.push(toPosix(relative(root, full)));
  }
  return files.sort();
}

async function readText(root: string, relativeFile: string): Promise<string | null> {
  try {
    return await readFile(join(root, relativeFile), 'utf8');
  } catch {
    return null;
  }
}

function themeScore(relativeFile: string): number {
  const name = basename(relativeFile, extname(relativeFile)).toLowerCase();
  const base =
    name === 'theme' || name === 'themes'
      ? 0
      : name === 'colors' || name === 'colours'
        ? 10
        : name === 'palette'
          ? 20
          : 30;
  const depth = relativeFile.split('/').length;
  return base + depth;
}

export async function findThemeFile(root: string): Promise<FoundFile | null> {
  const files = (await listSourceFiles(root)).filter((file) =>
    THEME_NAME.test(basename(file, extname(file))),
  );
  files.sort((a, b) => themeScore(a) - themeScore(b) || a.localeCompare(b));
  for (const relativeFile of files) {
    const source = await readText(root, relativeFile);
    if (!source) continue;
    if (!COLOR_LITERAL.test(source)) continue;
    if (!/\bexport\b/.test(source)) continue;
    return { relativeFile, source };
  }
  return null;
}

function exportedComponentName(source: string): string | null {
  let program: t.Program;
  try {
    program = parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program;
  } catch {
    return null;
  }
  const isComponentName = (name: string | undefined): name is string =>
    typeof name === 'string' && /^[A-Z]/.test(name);
  for (const statement of program.body) {
    if (statement.type === 'ExportNamedDeclaration') {
      const declaration = statement.declaration;
      if (declaration?.type === 'FunctionDeclaration' && isComponentName(declaration.id?.name)) {
        return declaration.id.name;
      }
      if (declaration?.type === 'VariableDeclaration') {
        for (const declarator of declaration.declarations) {
          if (
            declarator.id.type === 'Identifier' &&
            isComponentName(declarator.id.name) &&
            (declarator.init?.type === 'ArrowFunctionExpression' ||
              declarator.init?.type === 'FunctionExpression')
          ) {
            return declarator.id.name;
          }
        }
      }
    }
    if (statement.type === 'ExportDefaultDeclaration') {
      const declaration = statement.declaration;
      if (
        (declaration.type === 'FunctionDeclaration' ||
          declaration.type === 'FunctionExpression') &&
        isComponentName(declaration.id?.name)
      ) {
        return declaration.id.name;
      }
      if (declaration.type === 'ArrowFunctionExpression' || declaration.type === 'FunctionExpression') {
        return 'Layout';
      }
    }
  }
  return null;
}

function layoutScore(relativeFile: string): number {
  const name = basename(relativeFile, extname(relativeFile));
  const match = LAYOUT_SCORES.find((entry) => entry.pattern.test(name));
  if (!match) return Number.POSITIVE_INFINITY;
  return match.score * 100 + relativeFile.split('/').length;
}

export async function findLayoutFile(root: string): Promise<FoundLayout | null> {
  const files = (await listSourceFiles(root)).filter((file) =>
    LAYOUT_SCORES.some((entry) => entry.pattern.test(basename(file, extname(file)))),
  );
  files.sort((a, b) => layoutScore(a) - layoutScore(b) || a.localeCompare(b));
  for (const relativeFile of files) {
    const source = await readText(root, relativeFile);
    if (!source) continue;
    const name = exportedComponentName(source);
    if (!name) continue;
    return { relativeFile, source, name };
  }
  return null;
}

export async function inspectAppFiles(root: string): Promise<AppFilesInspection> {
  const [theme, layout] = await Promise.all([findThemeFile(root), findLayoutFile(root)]);
  return { theme, layout };
}

export async function readInstalledPackages(root: string): Promise<string[]> {
  const source = await readText(root, 'package.json');
  if (!source) return [];
  try {
    const parsed = JSON.parse(source) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return Array.from(
      new Set([
        ...Object.keys(parsed.dependencies ?? {}),
        ...Object.keys(parsed.devDependencies ?? {}),
      ]),
    ).sort();
  } catch {
    return [];
  }
}
