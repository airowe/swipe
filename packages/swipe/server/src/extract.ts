import { transformSync, type PluginItem } from '@babel/core';
import { parse } from '@babel/parser';
import transformModulesCommonjs from '@babel/plugin-transform-modules-commonjs';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import type * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';
import { unknownTokenReference, type TokenContext } from './tokens';

const FENCE = /```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)(?:```|$)/g;

export function extractCode(reply: string): string {
  const blocks: string[] = [];
  for (const match of reply.matchAll(FENCE)) {
    blocks.push(match[1].trim());
  }
  if (blocks.length === 0) return reply.trim();
  const withExport = blocks.find((block) => /\bexport\b/.test(block));
  if (withExport) return withExport;
  return blocks.reduce((longest, block) => (block.length > longest.length ? block : longest), '');
}

export type ValidateInput = {
  code: string;
  name: string;
  allowedImports: readonly string[];
  expectedSignature: string;
  filename: string;
  originalSource: string;
  tokenContext?: TokenContext;
};

export type ValidateResult =
  | { ok: true; compiled: string; source: string }
  | { ok: false; reason: string };

export function parseProgram(code: string): t.Program {
  return parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program;
}

function importedSources(program: t.Program): string[] {
  const sources: string[] = [];
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    if (statement.importKind === 'type') continue;
    sources.push(statement.source.value);
  }
  return sources;
}

function findComponentNode(program: t.Program, name: string): t.Node | null {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      return statement.declaration;
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === name) {
      return declaration;
    }
    if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === 'Identifier' && declarator.id.name === name) {
          return declarator.init ?? declarator;
        }
      }
    }
    for (const specifier of statement.specifiers) {
      if (
        specifier.type === 'ExportSpecifier' &&
        specifier.exported.type === 'Identifier' &&
        specifier.exported.name === name
      ) {
        return statement;
      }
    }
  }
  return null;
}

export function exportsComponent(program: t.Program, name: string): boolean {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') return true;
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === name) return true;
    if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === 'Identifier' && declarator.id.name === name) return true;
      }
    }
    for (const specifier of statement.specifiers) {
      if (
        specifier.type === 'ExportSpecifier' &&
        specifier.exported.type === 'Identifier' &&
        specifier.exported.name === name
      ) {
        return true;
      }
    }
  }
  return false;
}

export type ExportKind = 'value' | 'type';

type ExportInfo = {
  defaultExport: boolean;
  named: Map<string, ExportKind>;
  hasExportAll: boolean;
};

function exportedName(node: t.Identifier | t.StringLiteral): string {
  return node.type === 'Identifier' ? node.name : node.value;
}

function patternNames(pattern: t.Node, names: string[]): void {
  if (pattern.type === 'Identifier') {
    names.push(pattern.name);
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties) {
      if (property.type === 'RestElement') patternNames(property.argument, names);
      else patternNames(property.value, names);
    }
    return;
  }
  if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements) {
      if (element) patternNames(element, names);
    }
    return;
  }
  if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, names);
  if (pattern.type === 'RestElement') patternNames(pattern.argument, names);
}

function collectExports(program: t.Program): ExportInfo {
  const named = new Map<string, ExportKind>();
  let defaultExport = false;
  let hasExportAll = false;
  for (const statement of program.body) {
    if (statement.type === 'ExportAllDeclaration') {
      hasExportAll = true;
      continue;
    }
    if (statement.type === 'ExportDefaultDeclaration') {
      defaultExport = true;
      continue;
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const statementKind: ExportKind = statement.exportKind === 'type' ? 'type' : 'value';
    if (statement.declaration) {
      const declaration = statement.declaration;
      if (
        declaration.type === 'TSInterfaceDeclaration' ||
        declaration.type === 'TSTypeAliasDeclaration'
      ) {
        if (declaration.id?.name) named.set(declaration.id.name, 'type');
      } else if (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') {
        if (declaration.id?.name) named.set(declaration.id.name, 'value');
      } else if (declaration.type === 'VariableDeclaration') {
        for (const declarator of declaration.declarations) {
          const names: string[] = [];
          patternNames(declarator.id, names);
          for (const name of names) named.set(name, statementKind);
        }
      } else if (declaration.type === 'TSEnumDeclaration') {
        if (declaration.id?.name) named.set(declaration.id.name, 'value');
      }
    }
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ExportSpecifier') {
        const kind: ExportKind =
          statementKind === 'type' || specifier.exportKind === 'type' ? 'type' : 'value';
        named.set(exportedName(specifier.exported), kind);
      }
      if (specifier.type === 'ExportDefaultSpecifier') {
        named.set(specifier.exported.name, 'value');
      }
      if (specifier.type === 'ExportNamespaceSpecifier') {
        named.set(specifier.exported.name, 'value');
      }
    }
  }
  return { defaultExport, named, hasExportAll };
}

function isComponentExport(node: t.Node): boolean {
  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'Identifier' ||
    node.type === 'CallExpression' ||
    node.type === 'ClassDeclaration' ||
    node.type === 'ClassExpression'
  ) {
    return true;
  }
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSTypeAssertion'
  ) {
    return isComponentExport(node.expression);
  }
  return false;
}

function defaultExportIsComponent(program: t.Program): boolean {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      return isComponentExport(statement.declaration);
    }
    if (statement.type === 'ExportNamedDeclaration') {
      for (const specifier of statement.specifiers) {
        if (
          specifier.type === 'ExportSpecifier' &&
          exportedName(specifier.exported) === 'default'
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

export type ModuleExports = {
  defaultExport: boolean;
  namedComponent: boolean;
  otherExports: string[];
};

export function describeModuleExports(source: string, name: string): ModuleExports | null {
  let program: t.Program;
  try {
    program = parseProgram(source);
  } catch {
    return null;
  }
  const info = collectExports(program);
  return {
    defaultExport: info.defaultExport,
    namedComponent: info.named.has(name),
    otherExports: Array.from(info.named.keys())
      .filter((exportName) => exportName !== name)
      .sort(),
  };
}

export function checkModuleContract(
  program: t.Program,
  originalProgram: t.Program,
  name: string,
): string | null {
  const original = collectExports(originalProgram);
  const candidate = collectExports(program);

  if (original.defaultExport) {
    if (!candidate.defaultExport) {
      return `export: the original default-exports ${name}; the version must keep a default export`;
    }
    if (!defaultExportIsComponent(program)) {
      return `export: the default export must stay a component (${name})`;
    }
  }
  if (original.named.has(name) && candidate.named.get(name) !== 'value') {
    return `export: ${name} must stay a named export (the original exports it as a named export)`;
  }
  if (original.hasExportAll && !candidate.hasExportAll) {
    return 'export: the original re-exports other modules with export *; keep that export';
  }
  for (const [exportName, kind] of original.named) {
    if (exportName === name) continue;
    const candidateKind = candidate.named.get(exportName);
    if (candidateKind === undefined) {
      return `export: ${exportName} is exported by the original file and must stay exported`;
    }
    if (candidateKind !== kind) {
      return `export: ${exportName} must stay a ${kind} export`;
    }
  }
  return null;
}

export function compileSource(code: string, filename: string): string {
  const result = transformSync(code, {
    filename,
    babelrc: false,
    configFile: false,
    presets: [
      [presetTypescript, { isTSX: true, allExtensions: true }],
      [presetReact, { runtime: 'automatic' }],
    ],
    plugins: [transformModulesCommonjs as PluginItem],
  });
  if (!result?.code) throw new Error('Babel produced no output');
  return result.code;
}

export function validateVersion(input: ValidateInput): ValidateResult {
  let program: t.Program;
  try {
    program = parseProgram(input.code);
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }

  const allowed = new Set(input.allowedImports);
  const disallowed = importedSources(program).filter((source) => !allowed.has(source));
  if (disallowed.length > 0) {
    return { ok: false, reason: `import not allowed: ${disallowed.join(', ')}` };
  }

  if (input.tokenContext) {
    const unknown = unknownTokenReference(input.code, input.tokenContext);
    if (unknown) {
      return { ok: false, reason: `unknown token: ${unknown}` };
    }
  }

  if (!exportsComponent(program, input.name)) {
    return { ok: false, reason: `export: component ${input.name} is not exported` };
  }

  let originalProgram: t.Program | null = null;
  try {
    originalProgram = parseProgram(input.originalSource);
  } catch {
    originalProgram = null;
  }
  if (originalProgram) {
    const contractProblem = checkModuleContract(program, originalProgram, input.name);
    if (contractProblem) {
      return { ok: false, reason: contractProblem };
    }
  }

  const node = findComponentNode(program, input.name);
  const signature =
    node && node.start != null && node.end != null
      ? hookSignature(input.code.slice(node.start, node.end))
      : hookSignature(input.code);
  if (signature !== input.expectedSignature) {
    return {
      ok: false,
      reason: `hook signature mismatch: expected ${input.expectedSignature || '(none)'}, got ${signature || '(none)'}`,
    };
  }

  try {
    return { ok: true, compiled: compileSource(input.code, input.filename), source: input.code };
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
}
