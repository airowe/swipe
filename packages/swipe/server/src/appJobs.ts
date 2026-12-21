import { posix } from 'node:path';
import type * as t from '@babel/types';
import {
  checkModuleContract,
  compileSource,
  describeModuleExports,
  exportsComponent,
  extractCode,
  parseProgram,
} from './extract';
import type { AskFn } from './redesign';
import type { CandidateFile, CandidateFileBase } from '../../shared/app';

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

export type AppJobSnapshot = {
  versions: AppVersionEvent[];
  dropped: number;
  done: boolean;
  plan: null;
  question: null;
};

export type AppJob = {
  snapshot: () => AppJobSnapshot;
  waitForVersions: (since: number, timeoutMs: number) => Promise<AppJobSnapshot>;
  finished: Promise<void>;
};

type Waiter = {
  since: number;
  resolve: (snapshot: AppJobSnapshot) => void;
  timer: ReturnType<typeof setTimeout>;
};

const FENCE = /```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)(?:```|$)/g;
const FILE_MARKER = /^\s*\/\/\s*file:\s*(\S+)\s*$/;

function normalizeRelative(path: string): string | null {
  let trimmed = path.trim().replace(/\\/g, '/');
  if (trimmed.startsWith('./')) trimmed = trimmed.slice(2);
  if (!trimmed || trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) return null;
  const normalized = posix.normalize(trimmed);
  if (normalized.startsWith('..') || normalized === '.' || normalized.startsWith('/')) return null;
  return normalized;
}

function markerIn(text: string): string | null {
  let found: string | null = null;
  for (const line of text.split('\n')) {
    const match = FILE_MARKER.exec(line);
    if (match) found = match[1];
  }
  return found;
}

export function parseCandidateFiles(reply: string, defaultRelativeFile: string): CandidateFile[] | string {
  const blocks: Array<{ path: string | null; source: string }> = [];
  let previousEnd = 0;
  for (const match of reply.matchAll(FENCE)) {
    const index = match.index ?? 0;
    const before = markerIn(reply.slice(previousEnd, index));
    previousEnd = index + match[0].length;
    let source = match[1].trim();
    let path = before;
    const firstNewline = source.indexOf('\n');
    const firstLine = firstNewline === -1 ? source : source.slice(0, firstNewline);
    const inside = FILE_MARKER.exec(firstLine);
    if (inside) {
      if (!path) path = inside[1];
      source = firstNewline === -1 ? '' : source.slice(firstNewline + 1).trim();
    }
    blocks.push({ path, source });
  }
  const defaultPath = normalizeRelative(defaultRelativeFile);
  if (!defaultPath) return `invalid file path: ${defaultRelativeFile}`;
  if (blocks.length === 0) {
    const source = reply.trim();
    if (!source) return 'reply was empty';
    return [{ relativeFile: defaultPath, source }];
  }
  const anyMarked = blocks.some((block) => block.path !== null);
  if (!anyMarked) {
    const source = extractCode(reply);
    if (!source) return 'reply was empty';
    return [{ relativeFile: defaultPath, source }];
  }
  const files: CandidateFile[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    const path = normalizeRelative(block.path ?? defaultPath);
    if (!path) return `invalid file path: ${block.path ?? defaultRelativeFile}`;
    if (seen.has(path)) return `duplicate file in reply: ${path}`;
    seen.add(path);
    if (!block.source) return `empty file in reply: ${path}`;
    files.push({ relativeFile: path, source: block.source });
  }
  return files;
}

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

function exportedShape(program: t.Program): Shape {
  const shape: Shape = new Map();
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== 'Identifier' || !declarator.init) continue;
      const init = unwrapExpression(declarator.init);
      if (init?.type !== 'ObjectExpression') continue;
      collectShape(declarator.id.name, init, shape);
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

export function startAppJob(input: {
  name: string;
  directions: readonly string[];
  ask: AskFn;
  buildPrompt: (direction: string) => string;
  validate: (reply: string) => Promise<CandidateValidation>;
}): AppJob {
  const versions: AppVersionEvent[] = [];
  const waiters = new Set<Waiter>();
  let dropped = 0;
  let done = false;
  let remaining = input.directions.length;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const snapshot = (): AppJobSnapshot => ({
    versions: [...versions],
    dropped,
    done,
    plan: null,
    question: null,
  });

  const notify = () => {
    for (const waiter of waiters) {
      if (versions.length > waiter.since || done) {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(snapshot());
      }
    }
  };

  const settleOne = () => {
    remaining -= 1;
    if (remaining === 0) {
      done = true;
      resolveFinished();
    }
    notify();
  };

  for (const direction of input.directions) {
    input
      .ask(input.buildPrompt(direction), direction)
      .then(async (reply) => {
        const result = await input.validate(reply);
        if (!result.ok) {
          dropped += 1;
          return;
        }
        versions.push({
          index: versions.length,
          code: result.code,
          source: result.source,
          signature: '',
          name: input.name,
          direction,
          files: result.files,
        });
      })
      .catch(() => {
        dropped += 1;
      })
      .finally(settleOne);
  }

  return {
    snapshot,
    finished,
    waitForVersions(since, timeoutMs) {
      if (versions.length > since || done) return Promise.resolve(snapshot());
      return new Promise<AppJobSnapshot>((resolve) => {
        const waiter: Waiter = {
          since,
          resolve,
          timer: setTimeout(() => {
            waiters.delete(waiter);
            resolve(snapshot());
          }, timeoutMs),
        };
        waiters.add(waiter);
      });
    },
  };
}
