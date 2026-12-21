import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readlink, rename, rmdir, unlink, writeFile, chmod } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import type * as t from '@babel/types';
import { writeFileAtomic, type AtomicWriteFs } from './atomicWrite';
import { parseCandidateFiles } from './candidateFiles';
import { describeModuleExports, findComponentNode, parseProgram } from './extract';
import { validateGeneratedFiles } from './generateValidation';
import { insertComponentIntoParent, relativeImportPath } from './insertComponent';
import type { NexusImage } from './nexus';
import { buildInsertPrompt, DIRECTIONS, type PromptInspiration } from './prompt';
import type { AddedComponent, AskFn, VersionEvent } from './redesign';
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
};

export type InsertJobRequest = InsertRequest & { componentFile: string };

export type InsertVersionEvent = VersionEvent & { added: AddedComponent };

export type InsertJobSnapshot = {
  versions: InsertVersionEvent[];
  dropped: number;
  done: boolean;
  plan: null;
  question: null;
};

export type InsertJob = {
  snapshot: () => InsertJobSnapshot;
  waitForVersions: (since: number, timeoutMs: number) => Promise<InsertJobSnapshot>;
  finished: Promise<void>;
};

type Waiter = {
  since: number;
  resolve: (snapshot: InsertJobSnapshot) => void;
  timer: ReturnType<typeof setTimeout>;
};

type InsertCandidate =
  | { ok: true; parentSource: string; parentCode: string; added: AddedComponent }
  | { ok: false; reason: string };

export function defaultComponentFile(componentName: string): string {
  return `src/components/${componentName}.tsx`;
}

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

function takesProps(source: string, name: string): boolean {
  const node = findComponentNode(parseProgram(source), name);
  const fn = node as t.Node | null;
  return (
    fn !== null &&
    (fn.type === 'FunctionDeclaration' || fn.type === 'FunctionExpression' || fn.type === 'ArrowFunctionExpression') &&
    fn.params.length > 0
  );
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
  const component = files[0];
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
  if (takesProps(component.source, request.componentName)) {
    return fail(`${request.componentName} must take no props`);
  }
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
  const componentImports = componentAllowedImports({
    parentFile: request.relativeFile,
    componentFile: request.componentFile,
    parentImports: request.allowedImports,
    tokenImportPath: input.tokens?.importPath,
  });
  const tokenLines = input.tokens ? tokenPromptLines(input.tokens) : undefined;
  const versions: InsertVersionEvent[] = [];
  const waiters = new Set<Waiter>();
  let dropped = 0;
  let done = false;
  let remaining = directions.length;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const snapshot = (): InsertJobSnapshot => ({ versions: [...versions], dropped, done, plan: null, question: null });

  const notify = () => {
    for (const waiter of waiters) {
      if (versions.length > waiter.since || done) {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(snapshot());
      }
    }
  };

  const drop = (reason: string, direction: string) => {
    dropped += 1;
    input.onDrop?.(reason, direction);
  };

  const settleOne = () => {
    remaining -= 1;
    if (remaining === 0) {
      done = true;
      resolveFinished();
    }
    notify();
  };

  if (directions.length === 0) {
    done = true;
    resolveFinished();
  }

  for (const direction of directions) {
    const prompt = buildInsertPrompt({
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
    });
    input
      .ask(prompt, direction, request.image)
      .then((reply) => {
        const candidate = buildInsertCandidate({
          reply,
          parentSource: input.parentSource,
          request,
          componentImports,
          ...(input.tokens ? { tokens: input.tokens } : {}),
        });
        if (!candidate.ok) {
          drop(candidate.reason, direction);
          return;
        }
        versions.push({
          index: versions.length,
          code: candidate.parentCode,
          source: candidate.parentSource,
          signature: request.signature,
          name: request.name,
          direction,
          added: candidate.added,
          ...(input.tokens ? { tokenModule: { source: input.tokens.importPath, module: input.tokens.module } } : {}),
        });
      })
      .catch((error: unknown) => {
        drop(`ask failed: ${(error as Error)?.message ?? String(error)}`, direction);
      })
      .finally(settleOne);
  }

  return {
    snapshot,
    finished,
    waitForVersions(since, timeoutMs) {
      if (versions.length > since || done) return Promise.resolve(snapshot());
      return new Promise<InsertJobSnapshot>((resolve) => {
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

// Creates the new component file without ever replacing an existing file
// (a hard link from a temp file fails if the target exists), then replaces
// the parent atomically. If the parent write fails, the new file and any
// folders made for it are removed again.
export async function keepInsertFiles(
  input: { componentTarget: string; componentContent: string; parentTarget: string; parentContent: string },
  fs: InsertKeepFs = nodeKeepFs,
): Promise<InsertKeepResult> {
  const folder = dirname(input.componentTarget);
  let firstCreated: string | undefined;
  try {
    firstCreated = await fs.mkdir(folder, { recursive: true });
  } catch (error) {
    return { ok: false, conflict: false, error: (error as Error).message };
  }
  const temp = `${input.componentTarget}.swipe-tmp-${randomUUID()}`;
  let partialComponent = false;
  try {
    await fs.writeFile(temp, input.componentContent, 'utf8');
    try {
      await fs.link(temp, input.componentTarget);
    } catch (error) {
      if (!LINK_UNSUPPORTED.has(errorCode(error) ?? '') || !fs.writeFileExclusive) throw error;
      try {
        await fs.writeFileExclusive(input.componentTarget, input.componentContent);
      } catch (writeError) {
        partialComponent = errorCode(writeError) !== 'EEXIST';
        throw writeError;
      }
    }
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    if (partialComponent) await fs.unlink(input.componentTarget).catch(() => {});
    await removeCreatedFolders(fs, folder, firstCreated);
    const conflict = errorCode(error) === 'EEXIST';
    return { ok: false, conflict, error: (error as Error).message };
  }
  await fs.unlink(temp).catch(() => {});
  try {
    await writeFileAtomic(input.parentTarget, input.parentContent, fs);
  } catch (error) {
    await fs.unlink(input.componentTarget).catch(() => {});
    await removeCreatedFolders(fs, folder, firstCreated);
    return { ok: false, conflict: false, error: (error as Error).message };
  }
  return { ok: true };
}
