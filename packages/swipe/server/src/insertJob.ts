import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readlink, rename, rmdir, unlink, writeFile, chmod } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import type * as t from '@babel/types';
import { defaultComponentFile } from '../../shared/componentFile';
import type { InsertPlacement, InsertProps } from '../../shared/insertProps';
import { writeFileAtomic, type AtomicWriteFs } from './atomicWrite';
import { parseCandidateFiles } from './candidateFiles';
import { describeModuleExports, findComponentNode, parseProgram } from './extract';
import { loadedModules, validateGeneratedFiles } from './generateValidation';
import { insertComponentIntoParent, relativeImportPath } from './insertComponent';
import { createJobRunner, runDirections, withRetryNote, type Candidate, type JobSnapshot, type VersionJob } from './jobRunner';
import type { LuceReference } from './luce';
import type { NexusImage } from './nexus';
import type { OpenUiReference } from './openUi';
import {
  buildInsertPrompt,
  DIRECTIONS,
  withLuceHeader,
  withReusablesHeader,
  type PromptInspiration,
  type PromptLuce,
  type PromptOpenUi,
  type PromptReusables,
} from './prompt';
import type { AddedComponent, AskFn, VersionEvent } from './redesign';
import type { ReusablesReference } from './reusables';
import { tokenPromptLines, unknownTokenReference, type TokenContext } from './tokens';

export type InsertRequest = {
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  complaint: string;
  componentName: string;
  componentFile?: string;
  image?: NexusImage;
  referenceNotes?: string;
  inspiration?: PromptInspiration;
  openUi?: PromptOpenUi;
  reusables?: PromptReusables;
  luce?: PromptLuce;
  placement?: InsertPlacement;
  props?: InsertProps;
};

export type InsertJobRequest = InsertRequest & { componentFile: string };

// The poster only stands in for an image the user did not send. Shared by
// Add component, New screen and Ask requests.
export function applyOpenUiReference<T extends { image?: NexusImage; openUi?: PromptOpenUi }>(
  request: T,
  reference: OpenUiReference,
): T {
  const image = request.image ?? reference.poster;
  const posterImage = image !== undefined && image === reference.poster;
  return {
    ...request,
    openUi: {
      title: reference.title,
      app: reference.app,
      url: reference.url,
      ...(reference.description ? { description: reference.description } : {}),
      ...(reference.guide ? { guide: reference.guide } : {}),
      ...(reference.swift ? { swift: reference.swift } : {}),
      ...(posterImage ? { posterImage: true } : {}),
    },
    ...(image ? { image } : {}),
  };
}

export function applyReusablesReference(request: InsertJobRequest, reference: ReusablesReference): InsertJobRequest {
  return {
    ...request,
    reusables: {
      title: reference.title,
      kind: reference.kind,
      docsUrl: reference.docsUrl,
      ...(reference.description ? { description: reference.description } : {}),
      source: reference.source,
      ...(reference.dependencySources.length > 0 ? { dependencySources: reference.dependencySources } : {}),
      ...(reference.packages.length > 0 ? { packages: reference.packages } : {}),
    },
  };
}

export function applyLuceReference(request: InsertJobRequest, reference: LuceReference): InsertJobRequest {
  return {
    ...request,
    luce: {
      name: reference.name,
      slug: reference.slug,
      packageName: reference.packageName,
      docsUrl: reference.docsUrl,
      ...(reference.description ? { description: reference.description } : {}),
      ...(reference.prompt ? { prompt: reference.prompt } : {}),
      ...(reference.motion ? { motion: reference.motion } : {}),
    },
  };
}

export type InsertVersionEvent = VersionEvent & { added: AddedComponent };

export type InsertJobSnapshot = JobSnapshot<InsertVersionEvent>;

export type InsertJob = VersionJob<InsertVersionEvent>;

type InsertCandidate =
  | { ok: true; parentSource: string; parentCode: string; added: AddedComponent }
  | { ok: false; reason: string };

export { defaultComponentFile };

// The client previews the new component with the parent's require map, which is
// keyed by the parent's import strings. A relative string only names the same
// module when both files live in the same folder.
export function componentAllowedImports(input: {
  parentFile: string;
  componentFile: string;
  parentImports: readonly string[];
  tokenImportPath?: string;
}): string[] {
  const sameFolder = posix.dirname(input.parentFile) === posix.dirname(input.componentFile);
  const allowed = new Set(['react', 'react-native']);
  for (const source of input.parentImports) {
    if (!source.startsWith('.') || sameFolder) allowed.add(source);
  }
  if (input.tokenImportPath) allowed.add(input.tokenImportPath);
  return Array.from(allowed);
}

function moduleSourcesOf(source: string): string[] {
  try {
    const sources: string[] = [];
    for (const statement of parseProgram(source).body) {
      if (statement.type === 'ImportDeclaration') sources.push(statement.source.value);
      if ((statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportAllDeclaration') && statement.source) {
        sources.push(statement.source.value);
      }
    }
    return sources;
  } catch {
    return [];
  }
}

// Swipe's preview cannot run worklets, so a Luce adaptation may not use them even when the parent does.
const WORKLET_PACKAGES = ['react-native-reanimated', 'react-native-worklets'];

// The Luce prompt tells the model not to import these, so a Luce request never offers them even when the parent does.
const LUCE_FORBIDDEN_PACKAGES = ['@shopify/react-native-skia', 'lucide-react-native', ...WORKLET_PACKAGES];
const LUCE_PACKAGE_SCOPE = '@luce-ui/';

function isPackageOrSubpath(module: string, name: string): boolean {
  return module === name || module.startsWith(`${name}/`);
}

function importsWorklets(source: string): boolean {
  return loadedModules(source).some((module) => WORKLET_PACKAGES.some((name) => isPackageOrSubpath(module, name)));
}

function isLuceForbidden(module: string): boolean {
  return module.startsWith(LUCE_PACKAGE_SCOPE) || LUCE_FORBIDDEN_PACKAGES.some((name) => isPackageOrSubpath(module, name));
}

function withoutLuceForbiddenImports(imports: readonly string[]): string[] {
  return imports.filter((module) => !isLuceForbidden(module));
}

function withAttribution(source: string, request: InsertJobRequest): string {
  if (request.reusables) return withReusablesHeader(source, request.reusables);
  if (request.luce) return withLuceHeader(source, request.luce);
  return source;
}

function propsParamCount(source: string, name: string): number {
  const fn = findComponentNode(parseProgram(source), name) as t.Node | null;
  if (fn === null) return 0;
  if (fn.type !== 'FunctionDeclaration' && fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression') {
    return 0;
  }
  return fn.params.length;
}

// Without requested props the component takes none; with them it takes one props object.
function propsProblem(source: string, request: InsertJobRequest): string | null {
  const names = Object.keys(request.props ?? {});
  const params = propsParamCount(source, request.componentName);
  if (names.length === 0) return params > 0 ? `${request.componentName} must take no props` : null;
  return params === 1 ? null : `${request.componentName} must accept its props (${names.join(', ')}) as one props object`;
}

function buildInsertCandidate(input: {
  reply: string;
  parentSource: string;
  request: InsertJobRequest;
  componentImports: readonly string[];
  tokens?: TokenContext;
}): InsertCandidate {
  const fail = (reason: string): InsertCandidate => ({ ok: false, reason });
  const { request } = input;
  const files = parseCandidateFiles(input.reply, request.componentFile);
  if (typeof files === 'string') return fail(files);
  if (files.length !== 1 || files[0].relativeFile !== request.componentFile) {
    return fail(`reply must contain only ${request.componentFile}`);
  }
  if (request.luce && importsWorklets(files[0].source)) {
    return fail('Luce components must not import react-native-reanimated');
  }
  const component = { ...files[0], source: withAttribution(files[0].source, request) };
  const componentCheck = validateGeneratedFiles({
    files: [component],
    mainFile: request.componentFile,
    allowedImports: input.componentImports,
    installedPackages: [],
    newComponentName: request.componentName,
  });
  if (!componentCheck.ok) return fail(componentCheck.reason);
  if (!describeModuleExports(component.source, request.componentName)?.namedComponent) {
    return fail(`export: ${request.componentName} must be a named export (export function ${request.componentName}())`);
  }
  const propsIssue = propsProblem(component.source, request);
  if (propsIssue) return fail(propsIssue);
  if (input.tokens) {
    const unknown = unknownTokenReference(component.source, input.tokens);
    if (unknown) return fail(`unknown token: ${unknown}`);
  }
  const importSource = relativeImportPath(request.relativeFile, request.componentFile);
  const inserted = insertComponentIntoParent({
    parentSource: input.parentSource,
    parentName: request.name,
    childName: request.componentName,
    importPath: importSource,
    ...(request.placement ? { placement: request.placement } : {}),
    ...(request.props ? { props: request.props } : {}),
  });
  if (!inserted.ok) return fail(inserted.reason);
  const parentCheck = validateGeneratedFiles({
    files: [{ relativeFile: request.relativeFile, source: inserted.source }],
    mainFile: request.relativeFile,
    allowedImports: moduleSourcesOf(input.parentSource),
    installedPackages: [],
    existingFiles: [request.componentFile],
    parent: {
      relativeFile: request.relativeFile,
      originalSource: input.parentSource,
      name: request.name,
      signature: request.signature,
    },
  });
  if (!parentCheck.ok) return fail(parentCheck.reason);
  return {
    ok: true,
    parentSource: inserted.source,
    parentCode: parentCheck.compiled[request.relativeFile],
    added: {
      relativeFile: request.componentFile,
      name: request.componentName,
      source: component.source,
      code: componentCheck.compiled[request.componentFile],
      importSource,
    },
  };
}

export function startInsertJob(input: {
  parentSource: string;
  request: InsertJobRequest;
  ask: AskFn;
  directions?: readonly string[];
  tokens?: TokenContext;
  onDrop?: (reason: string, direction: string) => void;
}): InsertJob {
  const directions = input.directions ?? DIRECTIONS;
  const { request } = input;
  const allowedImports = componentAllowedImports({
    parentFile: request.relativeFile,
    componentFile: request.componentFile,
    parentImports: request.allowedImports,
    tokenImportPath: input.tokens?.importPath,
  });
  const componentImports = request.luce ? withoutLuceForbiddenImports(allowedImports) : allowedImports;
  const tokenLines = input.tokens ? tokenPromptLines(input.tokens) : undefined;
  const runner = createJobRunner<InsertVersionEvent>(directions.length);
  runDirections(runner, {
    directions,
    ask: (direction, retry) =>
      input.ask(
        withRetryNote(buildInsertPrompt({
          parentName: request.name,
          parentSource: input.parentSource,
          componentName: request.componentName,
          componentFile: request.componentFile,
          complaint: request.complaint,
          allowedImports: componentImports,
          direction,
          ...(tokenLines ? { tokenLines } : {}),
          ...(request.referenceNotes ? { referenceNotes: request.referenceNotes } : {}),
          ...(request.inspiration ? { inspiration: request.inspiration } : {}),
          ...(request.openUi ? { openUi: request.openUi } : {}),
          ...(request.reusables ? { reusables: request.reusables } : {}),
          ...(request.luce ? { luce: request.luce } : {}),
          ...(request.placement ? { placement: request.placement } : {}),
          ...(request.props ? { props: request.props } : {}),
        }), retry),
        direction,
        request.image,
      ),
    accept: (reply, direction): Candidate<InsertVersionEvent> => {
      const candidate = buildInsertCandidate({
        reply,
        parentSource: input.parentSource,
        request,
        componentImports,
        ...(input.tokens ? { tokens: input.tokens } : {}),
      });
      if (!candidate.ok) return candidate;
      return {
        ok: true,
        version: {
          code: candidate.parentCode,
          source: candidate.parentSource,
          signature: request.signature,
          name: request.name,
          direction,
          added: candidate.added,
          ...(input.tokens ? { tokenModule: { source: input.tokens.importPath, module: input.tokens.module } } : {}),
        },
      };
    },
    ...(input.onDrop ? { onDrop: input.onDrop } : {}),
  });
  return runner.job;
}

export type InsertKeepFs = AtomicWriteFs & {
  mkdir: (path: string, options: { recursive: true }) => Promise<string | undefined>;
  rmdir: (path: string) => Promise<void>;
  link: (existingPath: string, newPath: string) => Promise<void>;
  writeFileExclusive?: (path: string, data: string) => Promise<void>;
};

const nodeKeepFs: InsertKeepFs = {
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  rename: (from, to) => rename(from, to),
  unlink: (path) => unlink(path),
  lstat: (path) => lstat(path),
  readlink: (path) => readlink(path),
  chmod: (path, mode) => chmod(path, mode),
  mkdir: (path, options) => mkdir(path, options),
  rmdir: (path) => rmdir(path),
  link: (existingPath, newPath) => link(existingPath, newPath),
  writeFileExclusive: (path, data) => writeFile(path, data, { encoding: 'utf8', flag: 'wx' }),
};

export type InsertKeepResult = { ok: true } | { ok: false; conflict: boolean; error: string };

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

const LINK_UNSUPPORTED = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK']);

// Removes folders this keep created, deepest first, stopping at the first one
// that is not empty or was already there.
async function removeCreatedFolders(fs: InsertKeepFs, deepest: string, firstCreated: string | undefined) {
  if (!firstCreated) return;
  let current = deepest;
  for (;;) {
    try {
      await fs.rmdir(current);
    } catch {
      return;
    }
    if (current === firstCreated) return;
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

export type NewFileResult =
  | { ok: true; undo: () => Promise<void> }
  | { ok: false; conflict: boolean; error: string };

// Creates a new file without ever replacing an existing one (a hard link from a
// temp file fails if the target exists). Folders made for it are removed again
// on failure or by undo.
export async function createNewFile(
  target: string,
  content: string,
  fs: InsertKeepFs = nodeKeepFs,
): Promise<NewFileResult> {
  const folder = dirname(target);
  let firstCreated: string | undefined;
  try {
    firstCreated = await fs.mkdir(folder, { recursive: true });
  } catch (error) {
    return { ok: false, conflict: false, error: (error as Error).message };
  }
  const temp = `${target}.swipe-tmp-${randomUUID()}`;
  let partial = false;
  try {
    await fs.writeFile(temp, content, 'utf8');
    try {
      await fs.link(temp, target);
    } catch (error) {
      if (!LINK_UNSUPPORTED.has(errorCode(error) ?? '') || !fs.writeFileExclusive) throw error;
      try {
        await fs.writeFileExclusive(target, content);
      } catch (writeError) {
        partial = errorCode(writeError) !== 'EEXIST';
        throw writeError;
      }
    }
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    if (partial) await fs.unlink(target).catch(() => {});
    await removeCreatedFolders(fs, folder, firstCreated);
    return { ok: false, conflict: errorCode(error) === 'EEXIST', error: (error as Error).message };
  }
  await fs.unlink(temp).catch(() => {});
  return {
    ok: true,
    undo: async () => {
      await fs.unlink(target).catch(() => {});
      await removeCreatedFolders(fs, folder, firstCreated);
    },
  };
}

// Creates the new component file, then replaces the parent atomically. If the
// parent write fails, the new file and any folders made for it are removed.
export async function keepInsertFiles(
  input: { componentTarget: string; componentContent: string; parentTarget: string; parentContent: string },
  fs: InsertKeepFs = nodeKeepFs,
): Promise<InsertKeepResult> {
  const created = await createNewFile(input.componentTarget, input.componentContent, fs);
  if (!created.ok) return created;
  try {
    await writeFileAtomic(input.parentTarget, input.parentContent, fs);
  } catch (error) {
    await created.undo();
    return { ok: false, conflict: false, error: (error as Error).message };
  }
  return { ok: true };
}
