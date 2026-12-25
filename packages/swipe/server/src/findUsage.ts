import { readFile } from 'node:fs/promises';
import { basename, extname, join, posix } from 'node:path';
import type * as t from '@babel/types';
import { scanSource } from '../../shared/sourceScanner';
import { isReferenced, parseSource, rendersComponent } from './deleteUsage';
import { isRecord } from './isRecord';
import { SOURCE_EXTENSIONS, listFiles } from './tokens';

export type Usage = {
  relativeFile: string;
  // The name the file imports the component under.
  name: string;
};

type Project = {
  files: ReadonlySet<string>;
  read: (relativeFile: string) => Promise<string | null>;
};

type Component = { relativeFile: string; name: string };

type Imported = { source: string; exported: string };

const SUFFIXES = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
const CONFIG_FILES = ['tsconfig.json', 'jsconfig.json'];
const TEST_FILE = /(?:^|\/)__(?:tests|mocks)__\/|\.(?:spec|test)\.\w+$|\.d\.ts$/;
const STORY_FILE = /\.stories\.\w+$/;

function programOf(source: string | null): t.Program | null {
  if (source === null) return null;
  try {
    return parseSource(source);
  } catch {
    return null;
  }
}

// The configuration may have comments and trailing commas.
function compilerOptions(text: string | null): Record<string, unknown> {
  try {
    const config: unknown = JSON.parse(scanSource(text ?? '').text.replace(/,(\s*[}\]])/g, '$1'));
    return isRecord(config) && isRecord(config.compilerOptions) ? config.compilerOptions : {};
  } catch {
    return {};
  }
}

function aliasTargets(source: string, pattern: string, targets: unknown): string[] {
  const [prefix, suffix] = pattern.split('*');
  const matches = suffix === undefined ? source === pattern : source.startsWith(prefix) && source.endsWith(suffix);
  if (!matches || !Array.isArray(targets)) return [];
  const matched = source.slice(prefix.length, source.length - (suffix ?? '').length);
  return targets.filter((target) => typeof target === 'string').map((target) => target.replace('*', () => matched));
}

function closestConfig(files: ReadonlySet<string>, dir: string): string | null {
  const found = CONFIG_FILES.map((name) => posix.join(dir, name)).find((file) => files.has(file));
  if (found) return found;
  return dir === '.' ? null : closestConfig(files, posix.dirname(dir));
}

async function aliasedPaths(project: Project, fromFile: string, source: string): Promise<string[]> {
  const config = closestConfig(project.files, posix.dirname(fromFile));
  if (!config) return [];
  const { baseUrl, paths } = compilerOptions(await project.read(config));
  const aliased = Object.entries(isRecord(paths) ? paths : {}).flatMap(([pattern, targets]) =>
    aliasTargets(source, pattern, targets),
  );
  const base = posix.join(posix.dirname(config), typeof baseUrl === 'string' ? baseUrl : '.');
  return [...aliased, ...(typeof baseUrl === 'string' ? [source] : [])].map((path) => posix.join(base, path));
}

async function importedFile(project: Project, fromFile: string, source: string): Promise<string | null> {
  const paths = source.startsWith('.')
    ? [posix.join(posix.dirname(fromFile), source)]
    : await aliasedPaths(project, fromFile, source);
  return paths.flatMap((path) => SUFFIXES.map((suffix) => `${path}${suffix}`)).find((file) => project.files.has(file)) ?? null;
}

function nameOf(node: t.Identifier | t.StringLiteral): string {
  return node.type === 'Identifier' ? node.name : node.value;
}

function importsOf(program: t.Program): Map<string, Imported> {
  const imports = new Map<string, Imported>();
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ImportNamespaceSpecifier') continue;
      const exported = specifier.type === 'ImportSpecifier' ? nameOf(specifier.imported) : 'default';
      imports.set(specifier.local.name, { source: statement.source.value, exported });
    }
  }
  return imports;
}

// What the file exports under a name: one of its own names, or an expression.
function exportedValue(program: t.Program, exported: string): string | t.Node | null {
  for (const statement of program.body) {
    if (statement.type === 'ExportNamedDeclaration' && !statement.source) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === 'ExportSpecifier' && nameOf(specifier.exported) === exported) return specifier.local.name;
      }
    }
    if (statement.type === 'ExportDefaultDeclaration' && exported === 'default') {
      const { declaration } = statement;
      return declaration.type === 'Identifier' ? declaration.name : declaration;
    }
  }
  return exported === 'default' ? null : exported;
}

function reexports(program: t.Program, exported: string): Imported[] {
  const value = exportedValue(program, exported);
  const imported = typeof value === 'string' ? importsOf(program).get(value) : undefined;
  if (imported) return [imported];
  return program.body.flatMap((statement) => {
    if (statement.type === 'ExportAllDeclaration') {
      return exported === 'default' ? [] : [{ source: statement.source.value, exported }];
    }
    if (statement.type !== 'ExportNamedDeclaration' || !statement.source) return [];
    const source = statement.source.value;
    return statement.specifiers.flatMap((specifier) =>
      specifier.type === 'ExportSpecifier' && nameOf(specifier.exported) === exported
        ? [{ source, exported: specifier.local.name }]
        : [],
    );
  });
}

function initializerOf(program: t.Program, name: string): t.Node | null {
  const declarations = program.body.map((statement) =>
    statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement,
  );
  const declarators = declarations.flatMap((node) => (node?.type === 'VariableDeclaration' ? node.declarations : []));
  return declarators.find(({ id }) => id.type === 'Identifier' && id.name === name)?.init ?? null;
}

// `memo(Card)` is still Card.
function isWrapped(node: t.Node | null, name: string): boolean {
  return node?.type === 'CallExpression' && isReferenced(node, name);
}

function exportsComponent(program: t.Program, exported: string, { relativeFile, name }: Component): boolean {
  const value = exportedValue(program, exported);
  if (value === null) return false;
  if (typeof value === 'string') return value === name || isWrapped(initializerOf(program, value), name);
  const isFunction =
    value.type === 'FunctionDeclaration' || value.type === 'FunctionExpression' || value.type === 'ArrowFunctionExpression';
  if (!isFunction) return isWrapped(value, name);
  // A function without a name is known by the name of its file.
  const ownName = value.type === 'ArrowFunctionExpression' ? undefined : value.id?.name;
  return (ownName ?? basename(relativeFile, extname(relativeFile))) === name;
}

async function isImportOf(
  project: Project,
  component: Component,
  fromFile: string,
  { source, exported }: Imported,
  seen: ReadonlySet<string> = new Set(),
): Promise<boolean> {
  const file = await importedFile(project, fromFile, source);
  if (!file || seen.has(`${file}#${exported}`)) return false;
  const program = programOf(await project.read(file));
  if (!program) return false;
  if (file === component.relativeFile) return exportsComponent(program, exported, component);
  const visited = new Set([...seen, `${file}#${exported}`]);
  for (const next of reexports(program, exported)) {
    if (await isImportOf(project, component, file, next, visited)) return true;
  }
  return false;
}

function searchRank(relativeFile: string): number {
  if (STORY_FILE.test(relativeFile)) return 2;
  return relativeFile.startsWith('src/') ? 0 : 1;
}

async function openProject(root: string, component: Component): Promise<Project> {
  const sources = new Map<string, Promise<string | null>>();
  const read = (relativeFile: string) => {
    const known = sources.get(relativeFile);
    if (known) return known;
    const source = readFile(join(root, relativeFile), 'utf8').catch(() => null);
    sources.set(relativeFile, source);
    return source;
  };
  return { files: new Set([...(await listFiles(root)), component.relativeFile]), read };
}

// The first file that imports the component and renders it. Files under src/
// come first, and stories, which the app does not show, last.
export async function findUsage(root: string, relativeFile: string, name: string): Promise<Usage | null> {
  const component = { relativeFile: posix.normalize(relativeFile), name };
  const project = await openProject(root, component);
  const candidates = [...project.files]
    .filter((file) => file !== component.relativeFile && SOURCE_EXTENSIONS.has(extname(file)) && !TEST_FILE.test(file))
    .sort((a, b) => searchRank(a) - searchRank(b));
  for (const file of candidates) {
    const program = programOf(await project.read(file));
    if (!program) continue;
    for (const [local, imported] of importsOf(program)) {
      if (rendersComponent(program, local) && (await isImportOf(project, component, file, imported))) {
        return { relativeFile: file, name: local };
      }
    }
  }
  return null;
}
