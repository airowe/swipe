import { posix } from 'node:path';
import type * as t from '@babel/types';
import {
  checkModuleContract,
  compileSource,
  describeModuleExports,
  exportsComponent,
  parseProgram,
} from './extract';
import { createJobRunner, runDirections, withRetryNote, type Candidate, type JobHooks, type JobSnapshot, type VersionJob } from './jobRunner';
import type { AskFn } from './redesign';
import type { CandidateFileBase } from '../../shared/app';

export { parseCandidateFiles } from './candidateFiles';

export type AppValidateResult =
  | { ok: true; compiled: string; source: string }
  | { ok: false; reason: string };

export type CandidateValidation =
  | { ok: true; code: string; source: string; files: CandidateFileBase[] }
  | { ok: false; reason: string };

export type AppVersionEvent = {
  index: number;
  code: string;
  source: string;
  signature: string;
  name: string;
  direction: string;
  files: CandidateFileBase[];
};

export type AppJobSnapshot = JobSnapshot<AppVersionEvent>;

export type AppJob = VersionJob<AppVersionEvent>;

function unwrapExpression(node: t.Node | null | undefined): t.Node | null {
  if (!node) return null;
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSTypeAssertion'
  ) {
    return unwrapExpression(node.expression);
  }
  return node;
}

function propertyKeyName(node: t.Node): string | null {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'NumericLiteral') return String(node.value);
  return null;
}

type Leaf = { kind: 'object' } | { kind: 'string'; value: string } | { kind: 'number'; value: number } | { kind: 'boolean'; value: boolean } | { kind: 'other' };

type Shape = Map<string, Leaf>;

function collectShape(path: string, raw: t.Node, shape: Shape): void {
  const node = unwrapExpression(raw);
  if (!node) {
    shape.set(path, { kind: 'other' });
    return;
  }
  if (node.type === 'ObjectExpression') {
    shape.set(path, { kind: 'object' });
    for (const property of node.properties) {
      if (property.type !== 'ObjectProperty' || property.computed) continue;
      const key = propertyKeyName(property.key);
      if (key === null) continue;
      collectShape(`${path}.${key}`, property.value, shape);
    }
    return;
  }
  if (node.type === 'StringLiteral') {
    shape.set(path, { kind: 'string', value: node.value });
    return;
  }
  if (node.type === 'NumericLiteral') {
    shape.set(path, { kind: 'number', value: node.value });
    return;
  }
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument.type === 'NumericLiteral'
  ) {
    shape.set(path, { kind: 'number', value: -node.argument.value });
    return;
  }
  if (node.type === 'BooleanLiteral') {
    shape.set(path, { kind: 'boolean', value: node.value });
    return;
  }
  shape.set(path, { kind: 'other' });
}

function exportedNames(program: t.Program): string[] {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === 'ExportNamedDeclaration') {
      const declaration = statement.declaration;
      if (declaration) {
        if (
          declaration.type === 'FunctionDeclaration' ||
          declaration.type === 'ClassDeclaration' ||
          declaration.type === 'TSInterfaceDeclaration' ||
          declaration.type === 'TSTypeAliasDeclaration' ||
          declaration.type === 'TSEnumDeclaration'
        ) {
          if (declaration.id?.name) names.add(declaration.id.name);
        } else if (declaration.type === 'VariableDeclaration') {
          for (const declarator of declaration.declarations) {
            if (declarator.id.type === 'Identifier') names.add(declarator.id.name);
          }
        }
      }
      for (const specifier of statement.specifiers) {
        if (specifier.type === 'ExportSpecifier' && specifier.exported.type === 'Identifier') {
          names.add(specifier.exported.name);
        }
      }
    }
    if (statement.type === 'ExportDefaultDeclaration') names.add('default');
  }
  return Array.from(names).sort();
}

function declaredValues(statement: t.Node | null | undefined): Array<[string, t.Node]> {
  if (statement?.type !== 'VariableDeclaration') return [];
  return statement.declarations.flatMap(({ id, init }): Array<[string, t.Node]> =>
    id.type === 'Identifier' && init ? [[id.name, init]] : [],
  );
}

function topLevelValues(program: t.Program): Map<string, t.Node> {
  return new Map(
    program.body.flatMap((statement) =>
      declaredValues(statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement),
    ),
  );
}

function exportedShape(program: t.Program): Shape {
  const shape: Shape = new Map();
  const values = topLevelValues(program);
  const collect = (name: string, value: t.Node | null | undefined) => {
    const node = unwrapExpression(value);
    const object = node?.type === 'Identifier' ? unwrapExpression(values.get(node.name)) : node;
    if (object?.type === 'ObjectExpression') collectShape(name, object, shape);
  };
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') collect('default', statement.declaration);
    if (statement.type !== 'ExportNamedDeclaration' || statement.source) continue;
    for (const [name, value] of declaredValues(statement.declaration)) collect(name, value);
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ExportSpecifier' || specifier.exported.type !== 'Identifier') continue;
      collect(specifier.exported.name, specifier.local);
    }
  }
  return shape;
}

function isColorString(value: string): boolean {
  return (
    /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value) ||
    /^(rgb|rgba|hsl|hsla)\([^)]*\)$/i.test(value) ||
    /^[a-zA-Z]{3,20}$/.test(value)
  );
}

function isColorLike(value: string): boolean {
  return /^#|^(rgb|rgba|hsl|hsla)\(/i.test(value);
}

function resolveRelative(fromFile: string, source: string, extraFiles: readonly string[]): boolean {
  if (!source.startsWith('.')) return false;
  const base = posix.normalize(posix.join(posix.dirname(fromFile), source));
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}/index.ts`, `${base}/index.tsx`];
  const extras = new Set(extraFiles);
  return candidates.some((candidate) => extras.has(candidate));
}

function importDeclarations(program: t.Program): Array<{ source: string }> {
  const sources: Array<{ source: string }> = [];
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      if (statement.importKind === 'type') continue;
      sources.push({ source: statement.source.value });
    }
    if (statement.type === 'ExportNamedDeclaration' && statement.source) {
      sources.push({ source: statement.source.value });
    }
    if (statement.type === 'ExportAllDeclaration') {
      sources.push({ source: statement.source.value });
    }
  }
  return sources;
}

function packageName(source: string): string {
  const parts = source.split('/');
  if (source.startsWith('@')) return parts.slice(0, 2).join('/');
  return parts[0];
}

function checkImports(
  program: t.Program,
  filename: string,
  options: {
    allowedPackages: readonly string[];
    installed: readonly string[];
    extraFiles: readonly string[];
    allowAnyRelative: boolean;
  },
): string | null {
  const allowed = new Set(options.allowedPackages);
  const installed = new Set(options.installed);
  for (const { source } of importDeclarations(program)) {
    const relative = source.startsWith('.');
    if (relative) {
      if (options.allowAnyRelative) continue;
      if (allowed.has(source) || resolveRelative(filename, source, options.extraFiles)) continue;
      return `import not allowed: ${source}`;
    }
    if (!allowed.has(source)) return `import not allowed: ${source}`;
    if (source === 'react' || source === 'react-native') continue;
    if (!installed.has(packageName(source))) return `import not installed: ${source}`;
  }
  return null;
}

export function validateThemeCode(input: {
  code: string;
  originalSource: string;
  filename: string;
  extraFiles?: readonly string[];
}): AppValidateResult {
  let program: t.Program;
  let originalProgram: t.Program;
  try {
    program = parseProgram(input.code);
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
  try {
    originalProgram = parseProgram(input.originalSource);
  } catch (error) {
    return { ok: false, reason: `original theme file: ${(error as Error).message}` };
  }
  const importProblem = checkImports(program, input.filename, {
    allowedPackages: [],
    installed: [],
    extraFiles: input.extraFiles ?? [],
    allowAnyRelative: false,
  });
  if (importProblem) return { ok: false, reason: importProblem };
  const originalNames = exportedNames(originalProgram);
  const names = exportedNames(program);
  if (originalNames.join(',') !== names.join(',')) {
    return {
      ok: false,
      reason: `export: exported names must match the original (${originalNames.join(', ') || 'none'})`,
    };
  }
  const originalShape = exportedShape(originalProgram);
  const shape = exportedShape(program);
  for (const [path, leaf] of originalShape) {
    const candidate = shape.get(path);
    if (!candidate) return { ok: false, reason: `theme: missing key ${path}` };
    if (candidate.kind !== leaf.kind) return { ok: false, reason: `theme: ${path} must be a ${leaf.kind}` };
    if (leaf.kind === 'string' && candidate.kind === 'string') {
      if (!candidate.value.trim()) return { ok: false, reason: `theme: ${path} must not be empty` };
      if (isColorLike(leaf.value) && !isColorString(candidate.value)) {
        return { ok: false, reason: `theme: ${path} must be a color string literal` };
      }
    }
  }
  for (const path of shape.keys()) {
    if (!originalShape.has(path)) return { ok: false, reason: `theme: unexpected key ${path}` };
  }
  try {
    return { ok: true, compiled: compileSource(input.code, input.filename), source: input.code };
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
}

export function validateLayoutCode(input: {
  code: string;
  name: string;
  allowedImports: readonly string[];
  installed: readonly string[];
  filename: string;
  extraFiles?: readonly string[];
  requireComponent?: boolean;
  originalSource?: string;
}): AppValidateResult {
  let program: t.Program;
  try {
    program = parseProgram(input.code);
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
  const importProblem = checkImports(program, input.filename, {
    allowedPackages: [...input.allowedImports, 'react', 'react-native'],
    installed: input.installed,
    extraFiles: input.extraFiles ?? [],
    allowAnyRelative: false,
  });
  if (importProblem) return { ok: false, reason: importProblem };
  if (input.requireComponent !== false && !exportsComponent(program, input.name)) {
    return { ok: false, reason: `export: component ${input.name} is not exported` };
  }
  if (input.originalSource !== undefined && input.requireComponent !== false) {
    let originalProgram: t.Program | null = null;
    try {
      originalProgram = parseProgram(input.originalSource);
    } catch {
      originalProgram = null;
    }
    if (originalProgram) {
      const contractProblem = checkModuleContract(program, originalProgram, input.name);
      if (contractProblem) return { ok: false, reason: contractProblem };
    }
  }
  try {
    return { ok: true, compiled: compileSource(input.code, input.filename), source: input.code };
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
}

export function validateExtraFileCode(input: {
  code: string;
  filename: string;
  extraFiles: readonly string[];
  allowedPackages: readonly string[];
  installed: readonly string[];
}): AppValidateResult {
  let program: t.Program;
  try {
    program = parseProgram(input.code);
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
  const importProblem = checkImports(program, input.filename, {
    allowedPackages: input.allowedPackages,
    installed: input.installed,
    extraFiles: input.extraFiles,
    allowAnyRelative: false,
  });
  if (importProblem) return { ok: false, reason: importProblem };
  try {
    return { ok: true, compiled: compileSource(input.code, input.filename), source: input.code };
  } catch (error) {
    return { ok: false, reason: `compile: ${(error as Error).message}` };
  }
}

export function buildThemePrompt(input: {
  source: string;
  direction: string;
  filename: string;
}): string {
  return [
    'Create a new color theme for this React Native app. Return only the complete TS file, with no explanation and no markdown fences.',
    '',
    `Theme direction: ${input.direction}`,
    '',
    'Rules:',
    '- Keep exactly the same exports and type declarations as the original file.',
    '- Keep the same keys in every exported object, with the same nesting; change only the values.',
    '- Every color value must be a color string literal (hex such as \'#RRGGBB\', rgb()/hsl(), or a named color).',
    '- Do not import anything; keep the file self-contained. If a second file is truly required, put each file in its own fenced code block with a line "// file: <relative path>" first.',
    '- Change nothing else in the file structure.',
    '',
    `Original theme file (${input.filename}):`,
    input.source,
  ].join('\n');
}

export function buildNavigationPrompt(input: {
  name: string;
  source: string;
  direction: string;
  filename: string;
  allowedImports: readonly string[];
  installed: readonly string[];
}): string {
  const shape = describeModuleExports(input.source, input.name);
  const exportRule = shape?.defaultExport
    ? shape.namedComponent
      ? `- Export the component as \`export default function ${input.name}()\` with no props, and keep the named export \`${input.name}\`.`
      : `- Export the component as \`export default function ${input.name}()\` with no props.`
    : `- Export the component as \`export function ${input.name}()\` with no props.`;
  const otherExports =
    shape && shape.otherExports.length > 0
      ? [`- Keep these other exports from the original file, with the same names and kinds: ${shape.otherExports.join(', ')}.`]
      : [];
  return [
    'Redesign the root layout of this React Native app. Return only the complete TSX file, with no explanation and no markdown fences.',
    '',
    `Navigation direction: ${input.direction}`,
    '',
    'Rules:',
    exportRule,
    ...otherExports,
    '- Use only navigators and modules that are already installed and imported in this file; do not add packages.',
    `- Allowed imports: ${input.allowedImports.join(', ')}.`,
    `- Installed packages: ${input.installed.join(', ')}.`,
    '- You may add hooks (for example useState for a header menu); the layout remounts when the navigator changes.',
    '- Use the existing screens from their current import paths; keep using useTheme for navigation colors.',
    '- If a second file is truly required, put each file in its own fenced code block with a line "// file: <relative path>" first.',
    '',
    `Original root layout file (${input.filename}):`,
    input.source,
  ].join('\n');
}

export function startAppJob(input: JobHooks & {
  name: string;
  directions: readonly string[];
  ask: AskFn;
  buildPrompt: (direction: string) => string;
  validate: (reply: string) => Promise<CandidateValidation>;
}): AppJob {
  const runner = createJobRunner<AppVersionEvent>(input.directions.length);
  runDirections(runner, {
    directions: input.directions,
    ask: (direction, retry) => input.ask(withRetryNote(input.buildPrompt(direction), retry), direction),
    accept: async (reply, direction): Promise<Candidate<AppVersionEvent>> => {
      const result = await input.validate(reply);
      if (!result.ok) return result;
      return {
        ok: true,
        version: {
          code: result.code,
          source: result.source,
          signature: '',
          name: input.name,
          direction,
          files: result.files,
        },
      };
    },
    onDrop: input.onDrop,
    onRetry: input.onRetry,
  });
  return runner.job;
}
