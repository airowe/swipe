import { posix } from 'node:path';
import type * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';
import {
  checkModuleContract,
  compileSource,
  defaultExportIsComponent,
  findComponentNode,
  parseProgram,
} from './extract';

export type GeneratedFile = { relativeFile: string; source: string };

export type GeneratedValidation =
  | { ok: true; compiled: Record<string, string> }
  | { ok: false; reason: string };

export type GeneratedParent = {
  relativeFile: string;
  originalSource: string;
  name: string;
  signature: string;
};

export type ValidateGeneratedInput = {
  files: GeneratedFile[];
  mainFile: string;
  allowedImports: readonly string[];
  installedPackages: readonly string[];
  existingFiles?: readonly string[];
  newComponentName?: string;
  parent?: GeneratedParent;
  defaultExportFiles?: readonly string[];
  maxFiles?: number;
  maxBytes?: number;
};

export const MAX_GENERATED_FILES = 12;
export const MAX_GENERATED_BYTES = 256 * 1024;

const SAFE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\.(tsx?|jsx?|json)$/;
const CODE_FILE = /\.(tsx?|jsx?)$/;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
const ALWAYS_ALLOWED = new Set(['react', 'react-native']);

export function generatedPathProblem(relativeFile: string): string | null {
  if (!SAFE_PATH.test(relativeFile)) return `invalid path: ${relativeFile || '(empty)'}`;
  const segments = relativeFile.split('/');
  if (segments.some((segment) => segment === '.' || segment === '..')) return `invalid path: ${relativeFile}`;
  if (segments.includes('node_modules')) return `path must not be inside node_modules: ${relativeFile}`;
  if (segments[segments.length - 1] === 'package.json') return `package.json is not allowed: ${relativeFile}`;
  return null;
}

function packageName(source: string): string {
  const parts = source.split('/');
  return source.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function isNode(value: unknown): value is t.Node {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

function walk(node: t.Node, visit: (node: t.Node) => void): void {
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, visit);
    } else if (isNode(value)) {
      walk(value, visit);
    }
  }
}

// Every module the file can load: static imports, re-exports, require() and
// import() calls. A non-literal require/import() cannot be checked, so it is
// reported as a problem.
function moduleSources(program: t.Program): { sources: string[]; problem: string | null } {
  const sources: string[] = [];
  let problem: string | null = null;
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration' && statement.importKind !== 'type') {
      sources.push(statement.source.value);
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.source && statement.exportKind !== 'type') {
      sources.push(statement.source.value);
    }
    if (statement.type === 'ExportAllDeclaration' && statement.exportKind !== 'type') {
      sources.push(statement.source.value);
    }
  }
  walk(program, (node) => {
    if (node.type !== 'CallExpression') return;
    const isRequire = node.callee.type === 'Identifier' && node.callee.name === 'require';
    const isDynamicImport = node.callee.type === 'Import';
    if (!isRequire && !isDynamicImport) return;
    const [argument] = node.arguments;
    if (argument?.type === 'StringLiteral') sources.push(argument.value);
    else problem ??= 'import not allowed: non-literal require or import()';
  });
  return { sources, problem };
}

// The modules a source file loads at run time, as the validator sees them; an unparsable file loads none.
export function loadedModules(source: string): string[] {
  try {
    return moduleSources(parseProgram(source)).sources;
  } catch {
    return [];
  }
}

function resolveRelative(fromFile: string, source: string): string | null {
  const base = posix.normalize(posix.join(posix.dirname(fromFile), source));
  if (base === '.' || base.startsWith('..') || base.startsWith('/')) return null;
  return base;
}

function importProblem(
  relativeFile: string,
  sources: readonly string[],
  allowed: ReadonlySet<string>,
  installed: ReadonlySet<string>,
  known: ReadonlySet<string>,
): string | null {
  for (const source of sources) {
    if (source.startsWith('.')) {
      const base = resolveRelative(relativeFile, source);
      if (!base) return `import not allowed: ${source}`;
      if (allowed.has(source)) continue;
      if (RESOLVE_SUFFIXES.some((suffix) => known.has(`${base}${suffix}`))) continue;
      return `import not allowed: ${source}`;
    }
    if (ALWAYS_ALLOWED.has(source) || allowed.has(source) || installed.has(packageName(source))) continue;
    return `import not allowed: ${source}`;
  }
  return null;
}

function isComponentValue(node: t.Node | null | undefined): boolean {
  if (!node) return false;
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSTypeAssertion'
  ) {
    return isComponentValue(node.expression);
  }
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'ClassDeclaration' ||
    node.type === 'ClassExpression' ||
    node.type === 'CallExpression'
  );
}

function localDeclaration(program: t.Program, name: string): t.Node | null {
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
        if (declarator.id.type === 'Identifier' && declarator.id.name === name) return declarator.init ?? null;
      }
    }
  }
  return null;
}

function exportsComponentNamed(program: t.Program, name: string): boolean {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      const declaration = statement.declaration;
      if (
        (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') &&
        declaration.id?.name === name
      ) {
        return true;
      }
      if (declaration.type === 'Identifier' && declaration.name === name) {
        if (isComponentValue(localDeclaration(program, name))) return true;
      }
      continue;
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (
      (declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') &&
      declaration.id?.name === name
    ) {
      return true;
    }
    if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === 'Identifier' && declarator.id.name === name && isComponentValue(declarator.init)) {
          return true;
        }
      }
    }
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ExportSpecifier') continue;
      const exported = specifier.exported.type === 'Identifier' ? specifier.exported.name : specifier.exported.value;
      if (exported !== name) continue;
      if (statement.source || isComponentValue(localDeclaration(program, specifier.local.name))) return true;
    }
  }
  return false;
}

function parentProblem(program: t.Program, source: string, parent: GeneratedParent): string | null {
  let originalProgram: t.Program;
  try {
    originalProgram = parseProgram(parent.originalSource);
  } catch (error) {
    return `original parent file: ${(error as Error).message}`;
  }
  const contract = checkModuleContract(program, originalProgram, parent.name);
  if (contract) return contract;
  const node = findComponentNode(program, parent.name);
  if (!node) return `export: component ${parent.name} is not exported`;
  const signature =
    node.start != null && node.end != null ? hookSignature(source.slice(node.start, node.end)) : hookSignature(source);
  if (signature !== parent.signature) {
    return `hook signature mismatch: expected ${parent.signature || '(none)'}, got ${signature || '(none)'}`;
  }
  return null;
}

export function validateGeneratedFiles(input: ValidateGeneratedInput): GeneratedValidation {
  const fail = (reason: string): GeneratedValidation => ({ ok: false, reason });
  const maxFiles = input.maxFiles ?? MAX_GENERATED_FILES;
  const maxBytes = input.maxBytes ?? MAX_GENERATED_BYTES;
  if (input.files.length === 0) return fail('no files in the candidate');
  if (input.files.length > maxFiles) return fail(`too many files (${input.files.length}, max ${maxFiles})`);
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const file of input.files) {
    const problem = generatedPathProblem(file.relativeFile);
    if (problem) return fail(problem);
    if (seen.has(file.relativeFile)) return fail(`duplicate file: ${file.relativeFile}`);
    seen.add(file.relativeFile);
    totalBytes += Buffer.byteLength(file.source, 'utf8');
  }
  if (totalBytes > maxBytes) return fail(`candidate files are too large (${totalBytes} bytes, max ${maxBytes})`);
  if (!seen.has(input.mainFile)) return fail(`candidate must include ${input.mainFile}`);
  if (input.parent && input.parent.relativeFile !== input.mainFile) {
    return fail(`mainFile must be the parent file (${input.parent.relativeFile})`);
  }

  const allowed = new Set(input.allowedImports);
  const installed = new Set(input.installedPackages);
  const known = new Set([...seen, ...(input.existingFiles ?? [])]);
  const compiled: Record<string, string> = {};
  const programs = new Map<string, t.Program>();
  for (const file of input.files) {
    const where = `${file.relativeFile}: `;
    if (!CODE_FILE.test(file.relativeFile)) {
      try {
        JSON.parse(file.source);
      } catch (error) {
        return fail(`${where}invalid JSON: ${(error as Error).message}`);
      }
      continue;
    }
    let program: t.Program;
    try {
      program = parseProgram(file.source);
    } catch (error) {
      return fail(`${where}compile: ${(error as Error).message}`);
    }
    const { sources, problem } = moduleSources(program);
    if (problem) return fail(`${where}${problem}`);
    const importIssue = importProblem(file.relativeFile, sources, allowed, installed, known);
    if (importIssue) return fail(`${where}${importIssue}`);
    try {
      compiled[file.relativeFile] = compileSource(file.source, file.relativeFile);
    } catch (error) {
      return fail(`${where}compile: ${(error as Error).message}`);
    }
    programs.set(file.relativeFile, program);
  }

  if (input.newComponentName !== undefined) {
    const name = input.newComponentName;
    const found = Array.from(programs.values()).some((program) => exportsComponentNamed(program, name));
    if (!found) return fail(`export: no candidate file exports a component named ${name}`);
  }

  for (const relativeFile of input.defaultExportFiles ?? []) {
    const program = programs.get(relativeFile);
    if (!program || !defaultExportIsComponent(program)) return fail(`${relativeFile}: must default-export a component`);
  }

  if (input.parent) {
    const program = programs.get(input.mainFile);
    const main = input.files.find((file) => file.relativeFile === input.mainFile);
    if (!program || !main) return fail(`${input.mainFile}: parent file must be code`);
    const problem = parentProblem(program, main.source, input.parent);
    if (problem) return fail(`${input.mainFile}: ${problem}`);
  }

  return { ok: true, compiled };
}
