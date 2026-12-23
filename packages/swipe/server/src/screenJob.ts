import { join } from 'node:path';
import type * as t from '@babel/types';
import { parseCandidateFiles } from './candidateFiles';
import { findComponentNode, parseProgram } from './extract';
import { validateGeneratedFiles } from './generateValidation';
import { createJobRunner, runDirections, type Candidate, type VersionJob } from './jobRunner';
import type { NexusImage } from './nexus';
import { buildScreenPrompt, DIRECTIONS, screenNameForRoute, type PromptInspiration } from './prompt';
import type { AskFn, VersionEvent } from './redesign';

export type ScreenRequest = {
  prompt: string;
  route: string;
  image?: NexusImage;
  referenceNotes?: string;
  inspiration?: PromptInspiration;
  // Keep adds a <Link> to the new route on the home screen unless this is false.
  link?: boolean;
};

export type ScreenJobRequest = ScreenRequest & {
  relativeFile: string;
  componentName: string;
  allowedImports: string[];
};

export type RouterRoot = { dir: 'app' | 'src/app'; layoutFile: string };

export type ScreenJob = VersionJob<VersionEvent>;

export const ROUTE_SLUG = /^[a-z0-9][a-z0-9-]*$/;

const ROUTER_DIRS: ReadonlyArray<RouterRoot['dir']> = ['app', 'src/app'];

export function findRouterRoot(root: string, exists: (path: string) => boolean): RouterRoot | null {
  for (const dir of ROUTER_DIRS) {
    const layoutFile = `${dir}/_layout.tsx`;
    if (exists(join(root, layoutFile))) return { dir, layoutFile };
  }
  return null;
}

export const screenComponentName = screenNameForRoute;

// The client previews a screen with the root layout's require map, which only
// holds the layout's own imports. Relative strings would resolve from another
// folder than the layout's, so only package imports are offered.
export function screenAllowedImports(layoutSource: string): string[] {
  const allowed = new Set(['react', 'react-native']);
  let program: t.Program;
  try {
    program = parseProgram(layoutSource);
  } catch {
    return Array.from(allowed);
  }
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue;
    const source = statement.source.value;
    if (!source.startsWith('.') && !source.startsWith('/')) allowed.add(source);
  }
  return Array.from(allowed);
}

export function defaultExportName(program: t.Program): string | null {
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      const declaration = statement.declaration;
      if (declaration.type === 'Identifier') return declaration.name;
      if ((declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') && declaration.id) {
        return declaration.id.name;
      }
      return null;
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ExportSpecifier' || statement.source) continue;
      const exported = specifier.exported.type === 'Identifier' ? specifier.exported.name : specifier.exported.value;
      if (exported === 'default') return specifier.local.name;
    }
  }
  return null;
}

function takesProps(node: t.Node | null): boolean {
  return (
    node !== null &&
    (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') &&
    node.params.length > 0
  );
}

type ScreenCandidate = { ok: true; source: string; code: string } | { ok: false; reason: string };

export function buildScreenCandidate(input: { reply: string; request: ScreenJobRequest }): ScreenCandidate {
  const fail = (reason: string): ScreenCandidate => ({ ok: false, reason });
  const { request } = input;
  const files = parseCandidateFiles(input.reply, request.relativeFile);
  if (typeof files === 'string') return fail(files);
  if (files.length !== 1 || files[0].relativeFile !== request.relativeFile) {
    return fail(`reply must contain only ${request.relativeFile}`);
  }
  const [screen] = files;
  const check = validateGeneratedFiles({
    files: [screen],
    mainFile: request.relativeFile,
    allowedImports: request.allowedImports,
    installedPackages: [],
    newComponentName: request.componentName,
  });
  if (!check.ok) return fail(check.reason);
  const program = parseProgram(screen.source);
  const exported = defaultExportName(program);
  if (exported !== request.componentName) {
    return fail(
      `export: the default export must be ${request.componentName} (export default function ${request.componentName}())`,
    );
  }
  if (takesProps(findComponentNode(program, request.componentName))) {
    return fail(`${request.componentName} must take no props`);
  }
  return { ok: true, source: screen.source, code: check.compiled[request.relativeFile] };
}

export function startScreenJob(input: {
  appName: string;
  layoutSource: string;
  request: ScreenJobRequest;
  ask: AskFn;
  directions?: readonly string[];
  onDrop?: (reason: string, direction: string) => void;
}): ScreenJob {
  const directions = input.directions ?? DIRECTIONS;
  const { request } = input;
  const routerDir = request.relativeFile.startsWith('src/app/') ? 'src/app' : 'app';
  const runner = createJobRunner<VersionEvent>(directions.length);
  runDirections(runner, {
    directions,
    ask: (direction) =>
      input.ask(
        buildScreenPrompt({
          appName: input.appName,
          layoutSource: input.layoutSource,
          allowedImports: request.allowedImports,
          route: request.route,
          routerDir,
          prompt: request.prompt,
          direction,
          componentName: request.componentName,
          ...(request.referenceNotes ? { referenceNotes: request.referenceNotes } : {}),
          ...(request.inspiration ? { inspiration: request.inspiration } : {}),
        }),
        direction,
        request.image,
      ),
    accept: (reply, direction): Candidate<VersionEvent> => {
      const candidate = buildScreenCandidate({ reply, request });
      if (!candidate.ok) return candidate;
      return {
        ok: true,
        version: {
          code: candidate.code,
          source: candidate.source,
          signature: '',
          name: request.componentName,
          direction,
        },
      };
    },
    ...(input.onDrop ? { onDrop: input.onDrop } : {}),
  });
  return runner.job;
}
