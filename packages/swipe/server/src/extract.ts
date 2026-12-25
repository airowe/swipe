import { transformSync, type PluginItem } from '@babel/core';
import { parse } from '@babel/parser';
import transformModulesCommonjs from '@babel/plugin-transform-modules-commonjs';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import type * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';
import { repairDuplicateImports } from './importRepair';
import { unknownTokenReference, type TokenContext } from './tokens';

// An opening fence may carry an info string: a language, then optional
// attributes after a space or colon (```tsx title="a.tsx", ```tsx:a.tsx).
const FENCE_INFO = /(?:[\w+.-]+(?:[ \t:][^`\r\n]*)?)?[ \t]*\r?\n/.source;
const BACKTICKS = '```';
// Tildes are also code (~~~1), so they fence only at the start of a line.
const TILDES = /(?<=(?:^|\n)[ \t]*)~{3,}/.source;
const AFTER_TILDE_OPENING = /(?<=(?:^|\n)[ \t]*~{3,}[^`\r\n]*\r?\n)/.source;

// Group 1 is the code. A fence ends only at its own kind, or at the end of the reply.
export const FENCE = new RegExp(
  `(?:${BACKTICKS}|${TILDES})${FENCE_INFO}` +
    `(${AFTER_TILDE_OPENING}[\\s\\S]*?(?=${TILDES}|$)|[\\s\\S]*?(?=${BACKTICKS}|$))` +
    `(?:${BACKTICKS}|${TILDES})?`,
  'g',
);

function pickCodeBlock(reply: string): string {
  const blocks: string[] = [];
  for (const match of reply.matchAll(FENCE)) {
    blocks.push(match[1].trim());
  }
  if (blocks.length === 0) return reply.trim();
  const withExport = blocks.find((block) => /\bexport\b/.test(block));
  if (withExport) return withExport;
  return blocks.reduce((longest, block) => (block.length > longest.length ? block : longest), '');
}

// The code of a model reply, with duplicated imports merged.
export function extractCode(reply: string): string {
  return repairDuplicateImports(pickCodeBlock(reply));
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

export function isNode(value: unknown): value is t.Node {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

type Place = { parent: t.Node; key: string };

function walk(node: t.Node, visit: (node: t.Node, place: Place | null) => void, place: Place | null = null): void {
  visit(node, place);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, visit, { parent: node, key });
    } else if (isNode(value)) {
      walk(value, visit, { parent: node, key });
    }
  }
}

// Whether `require` here is the loader itself, handed on or called in a way that hides the module it loads.
function hidesRequire(node: t.Node, place: Place | null): boolean {
  if (node.type !== 'Identifier' || node.name !== 'require' || !place) return false;
  const { parent, key } = place;
  if (key === 'callee') return parent.type !== 'CallExpression' && parent.type !== 'OptionalCallExpression';
  if (key === 'key' || key === 'property') return 'computed' in parent && parent.computed === true;
  return parent.type !== 'TSTypeQuery';
}

const UNREADABLE_MODULE = 'import not allowed: non-literal require or import()';

// Every module the file can load: static imports, re-exports, import = require(),
// require() and import() calls. A non-literal require/import() cannot be
// checked, so it is reported as a problem.
export function moduleSources(program: t.Program): { sources: string[]; problem: string | null } {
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
  walk(program, (node, place) => {
    if (node.type === 'TSExternalModuleReference') sources.push(node.expression.value);
    if (hidesRequire(node, place)) problem ??= UNREADABLE_MODULE;
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return;
    const isRequire = node.callee.type === 'Identifier' && node.callee.name === 'require';
    const isDynamicImport = node.callee.type === 'Import';
    if (!isRequire && !isDynamicImport) return;
    const [argument] = node.arguments;
    if (argument?.type === 'StringLiteral') sources.push(argument.value);
    else problem ??= UNREADABLE_MODULE;
  });
  return { sources, problem };
}

type TopLevelBinding =
  | { kind: 'local'; node: t.Node | null }
  | { kind: 'imported' };

function topLevelBindings(program: t.Program): Map<string, TopLevelBinding> {
  const bindings = new Map<string, TopLevelBinding>();
  const bindDeclaration = (declaration: t.Node | null | undefined) => {
    if (!declaration) return;
    if (
      declaration.type === 'FunctionDeclaration' ||
      declaration.type === 'ClassDeclaration' ||
      declaration.type === 'TSDeclareFunction'
    ) {
      if (declaration.id?.name) bindings.set(declaration.id.name, { kind: 'local', node: declaration });
    } else if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === 'Identifier') {
          bindings.set(declarator.id.name, { kind: 'local', node: declarator.init ?? null });
        }
      }
    } else if (declaration.type === 'TSEnumDeclaration' || declaration.type === 'TSModuleDeclaration') {
      if (declaration.id?.type === 'Identifier') {
        bindings.set(declaration.id.name, { kind: 'local', node: declaration });
      }
    }
  };
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      for (const specifier of statement.specifiers) {
        bindings.set(specifier.local.name, { kind: 'imported' });
      }
    } else if (
      statement.type === 'VariableDeclaration' ||
      statement.type === 'FunctionDeclaration' ||
      statement.type === 'ClassDeclaration' ||
      statement.type === 'TSEnumDeclaration' ||
      statement.type === 'TSModuleDeclaration'
    ) {
      bindDeclaration(statement);
    } else if (statement.type === 'ExportNamedDeclaration') {
      bindDeclaration(statement.declaration);
    } else if (statement.type === 'ExportDefaultDeclaration') {
      bindDeclaration(statement.declaration);
    }
  }
  return bindings;
}

function resolveLocalBinding(program: t.Program, name: string): t.Node | null {
  const binding = topLevelBindings(program).get(name);
  return binding?.kind === 'local' ? binding.node : null;
}

// The export called `name`, or else the default export.
export function findComponentNode(program: t.Program, name: string): t.Node | null {
  return findNamedExport(program, name) ?? findDefaultExport(program);
}

function findDefaultExport(program: t.Program): t.Node | null {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      const declaration = statement.declaration;
      if (declaration.type === 'Identifier') {
        return resolveLocalBinding(program, declaration.name) ?? declaration;
      }
      return declaration;
    }
  }
  return findNamedExport(program, 'default');
}

function findNamedExport(program: t.Program, name: string): t.Node | null {
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (
      (declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') &&
      declaration.id?.name === name
    ) {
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
      if (specifier.type !== 'ExportSpecifier' || exportedName(specifier.exported) !== name) continue;
      if (!statement.source) {
        const local = resolveLocalBinding(program, specifier.local.name);
        if (local) return local;
      }
      return statement;
    }
  }
  return null;
}

export function exportsComponent(program: t.Program, name: string): boolean {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') return true;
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
        if (declarator.id.type === 'Identifier' && declarator.id.name === name) return true;
      }
    }
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ExportSpecifier') continue;
      const exported = exportedName(specifier.exported);
      if (exported === name || exported === 'default') return true;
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

export function exportedName(node: t.Identifier | t.StringLiteral): string {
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
      } else if (
        declaration.type === 'FunctionDeclaration' ||
        declaration.type === 'ClassDeclaration' ||
        declaration.type === 'TSDeclareFunction'
      ) {
        if (declaration.id?.name) named.set(declaration.id.name, 'value');
      } else if (declaration.type === 'VariableDeclaration') {
        const declarationKind: ExportKind = declaration.declare ? 'value' : statementKind;
        for (const declarator of declaration.declarations) {
          const names: string[] = [];
          patternNames(declarator.id, names);
          for (const name of names) named.set(name, declarationKind);
        }
      } else if (
        declaration.type === 'TSEnumDeclaration' ||
        declaration.type === 'TSModuleDeclaration'
      ) {
        if (declaration.id) named.set(exportedName(declaration.id), 'value');
      }
    }
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ExportSpecifier') {
        const exported = exportedName(specifier.exported);
        if (exported === 'default') {
          defaultExport = true;
          continue;
        }
        const kind: ExportKind =
          statementKind === 'type' || specifier.exportKind === 'type' ? 'type' : 'value';
        named.set(exported, kind);
      }
      if (specifier.type === 'ExportDefaultSpecifier') {
        if (specifier.exported.name === 'default') defaultExport = true;
        else named.set(specifier.exported.name, 'value');
      }
      if (specifier.type === 'ExportNamespaceSpecifier') {
        if (specifier.exported.name === 'default') defaultExport = true;
        else named.set(specifier.exported.name, 'value');
      }
    }
  }
  return { defaultExport, named, hasExportAll };
}

function isNonComponentExpression(node: t.Node): boolean {
  return (
    node.type === 'NumericLiteral' ||
    node.type === 'StringLiteral' ||
    node.type === 'BooleanLiteral' ||
    node.type === 'NullLiteral' ||
    node.type === 'BigIntLiteral' ||
    node.type === 'RegExpLiteral' ||
    node.type === 'ObjectExpression' ||
    node.type === 'ArrayExpression' ||
    node.type === 'TemplateLiteral' ||
    node.type === 'UnaryExpression' ||
    node.type === 'BinaryExpression' ||
    node.type === 'NewExpression' ||
    node.type === 'JSXElement' ||
    node.type === 'JSXFragment'
  );
}

function isComponentExport(
  node: t.Node | null,
  bindings: Map<string, TopLevelBinding>,
  seen: Set<string>,
): boolean {
  if (node === null) return true;
  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression' ||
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
    return isComponentExport(node.expression, bindings, seen);
  }
  if (node.type === 'Identifier') {
    const binding = bindings.get(node.name);
    // Imported or unknown bindings cannot be checked statically: accept them
    // rather than reject a good version.
    if (!binding || binding.kind === 'imported') return true;
    if (seen.has(node.name)) return true;
    seen.add(node.name);
    return isComponentExport(binding.node, bindings, seen);
  }
  // Only one branch has to be a possible component, and each branch follows
  // identifiers on its own.
  if (node.type === 'ConditionalExpression') {
    return [node.consequent, node.alternate].some((branch) =>
      isComponentExport(branch, bindings, new Set(seen)),
    );
  }
  if (node.type === 'LogicalExpression') {
    return [node.left, node.right].some((branch) =>
      isComponentExport(branch, bindings, new Set(seen)),
    );
  }
  return !isNonComponentExpression(node);
}

export function defaultExportIsComponent(program: t.Program): boolean {
  const bindings = topLevelBindings(program);
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      return isComponentExport(statement.declaration, bindings, new Set());
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ExportSpecifier') {
        if (exportedName(specifier.exported) !== 'default') continue;
        if (statement.source) return true;
        return isComponentExport(
          { type: 'Identifier', name: specifier.local.name } as t.Identifier,
          bindings,
          new Set(),
        );
      }
      if (
        (specifier.type === 'ExportDefaultSpecifier' ||
          specifier.type === 'ExportNamespaceSpecifier') &&
        specifier.exported.name === 'default'
      ) {
        return true;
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

  let originalProgram: t.Program | null = null;
  try {
    originalProgram = parseProgram(input.originalSource);
  } catch {
    originalProgram = null;
  }
  const original = originalProgram ? moduleSources(originalProgram) : { sources: [], problem: null };
  const loaded = moduleSources(program);
  const allowed = new Set([...input.allowedImports, ...original.sources]);
  const disallowed = Array.from(new Set(loaded.sources)).filter((source) => !allowed.has(source));
  if (disallowed.length > 0) {
    return { ok: false, reason: `import not allowed: ${disallowed.join(', ')}` };
  }
  if (loaded.problem && !original.problem) {
    return { ok: false, reason: loaded.problem };
  }

  if (input.tokenContext) {
    const unknown = unknownTokenReference(input.code, input.tokenContext, input.originalSource);
    if (unknown) {
      return { ok: false, reason: `unknown token: ${unknown}` };
    }
  }

  if (!exportsComponent(program, input.name)) {
    return { ok: false, reason: `export: component ${input.name} is not exported` };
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
