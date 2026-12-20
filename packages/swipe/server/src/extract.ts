import { transformSync, type PluginItem } from '@babel/core';
import { parse } from '@babel/parser';
import transformModulesCommonjs from '@babel/plugin-transform-modules-commonjs';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import type { Node, Program } from '@babel/types';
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
  tokenContext?: TokenContext;
};

export type ValidateResult =
  | { ok: true; compiled: string; source: string }
  | { ok: false; reason: string };

export function parseProgram(code: string): Program {
  return parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program;
}

function importedSources(program: Program): string[] {
  const sources: string[] = [];
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    if (statement.importKind === 'type') continue;
    sources.push(statement.source.value);
  }
  return sources;
}

function findComponentNode(program: Program, name: string): Node | null {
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

export function exportsComponent(program: Program, name: string): boolean {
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
  let program: Program;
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
