import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  gitDiff,
  postRoutes,
  readJsonRequest,
  sendJson,
  withTrailingNewline,
  type AppJobEntry,
  type ServerContext,
} from '../http';
import {
  NAVIGATION_DIRECTIONS,
  THEME_DIRECTIONS,
  type CandidateFile,
  type CandidateFileBase,
} from '../../../shared/app';
import { inspectAppFiles, readInstalledPackages } from '../appFiles';
import {
  buildNavigationPrompt,
  buildThemePrompt,
  parseCandidateFiles,
  startAppJob,
  validateExtraFileCode,
  validateLayoutCode,
  validateThemeCode,
  type CandidateValidation,
} from '../appJobs';
import { candidateFilesProblem } from '../generateValidation';
import { jobLogHooks } from '../jobRunner';
import { resolveInsideRoot, resolveSourceFile } from '../security';
import { matchFileFormat } from '../sourceText';
import { MAX_ALLOWED_IMPORTS, MAX_NAME_CHARS, MAX_RELATIVE_FILE_CHARS } from './fields';

async function captureBaseSources(root: string, files: CandidateFile[]): Promise<CandidateFileBase[]> {
  const result: CandidateFileBase[] = [];
  for (const file of files) {
    const target = await resolveInsideRoot(root, file.relativeFile);
    let baseSource: string | null = null;
    if (target) {
      try {
        baseSource = await readFile(target, 'utf8');
      } catch {
        baseSource = null;
      }
    }
    result.push({ relativeFile: file.relativeFile, source: file.source, baseSource });
  }
  return result;
}

function parseAppThemeRequest(body: unknown): { relativeFile: string } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  return { relativeFile: record.relativeFile };
}

function parseAppNavigationRequest(body: unknown): {
  relativeFile: string;
  name: string;
  allowedImports: string[];
} | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  if (typeof record.name !== 'string' || !record.name) return 'name must be a string';
  if (record.name.length > MAX_NAME_CHARS) return 'name is too long';
  if (
    !Array.isArray(record.allowedImports) ||
    record.allowedImports.length > MAX_ALLOWED_IMPORTS ||
    !record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)
  ) {
    return 'allowedImports must contain strings';
  }
  return {
    relativeFile: record.relativeFile,
    name: record.name,
    allowedImports: record.allowedImports as string[],
  };
}

async function handleAppInspect(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!(await readJsonRequest(req, res)).ok) return;
  const files = await inspectAppFiles(ctx.root);
  sendJson(res, 200, {
    theme: files.theme ? { relativeFile: files.theme.relativeFile } : null,
    layout: files.layout ? { relativeFile: files.layout.relativeFile, name: files.layout.name } : null,
  });
}

async function handleAppTheme(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const parsed = parseAppThemeRequest(body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const resolved = await resolveSourceFile(root, parsed.relativeFile);
  if (!resolved.ok) {
    sendJson(res, 400, { error: resolved.error });
    return;
  }
  const { target } = resolved;
  let source: string;
  try {
    source = await readFile(target, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${parsed.relativeFile}` });
    return;
  }
  const job = startAppJob({
    name: 'theme',
    directions: THEME_DIRECTIONS,
    ask: ctx.ask,
    buildPrompt: (direction) =>
      buildThemePrompt({ source, direction, filename: parsed.relativeFile }),
    validate: async (reply): Promise<CandidateValidation> => {
      const fail = (reason: string): CandidateValidation => ({ ok: false, reason });
      const files = parseCandidateFiles(reply, parsed.relativeFile);
      if (typeof files === 'string') return fail(files);
      for (const file of files) {
        const resolvedFile = await resolveSourceFile(root, file.relativeFile);
        if (!resolvedFile.ok) return fail(`${file.relativeFile}: ${resolvedFile.error}`);
      }
      const main = files.find((file) => file.relativeFile === parsed.relativeFile);
      if (!main) return fail(`reply must include ${parsed.relativeFile}`);
      const filesProblem = candidateFilesProblem(files, parsed.relativeFile);
      if (filesProblem) return fail(filesProblem);
      const extraFiles = files
        .filter((file) => file.relativeFile !== parsed.relativeFile)
        .map((file) => file.relativeFile);
      const check = validateThemeCode({
        code: main.source,
        originalSource: source,
        filename: parsed.relativeFile,
        extraFiles,
      });
      if (!check.ok) return fail(check.reason);
      for (const file of files) {
        if (file.relativeFile === parsed.relativeFile) continue;
        const extra = validateExtraFileCode({
          code: file.source,
          filename: file.relativeFile,
          extraFiles,
          allowedPackages: ['react', 'react-native'],
          installed: [],
        });
        if (!extra.ok) return fail(`${file.relativeFile}: ${extra.reason}`);
      }
      return { ok: true, code: check.compiled, source: main.source, files: await captureBaseSources(root, files) };
    },
    ...jobLogHooks(ctx.log, 'app'),
  });
  const jobId = randomUUID();
  ctx.jobs.set(jobId, {
    kind: 'app',
    job,
    mainFile: parsed.relativeFile,
    target,
    source,
    name: 'theme',
    request: 'Whole-app theme',
  });
  sendJson(res, 200, { jobId });
}

async function handleAppNavigation(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const parsed = parseAppNavigationRequest(body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const resolved = await resolveSourceFile(root, parsed.relativeFile);
  if (!resolved.ok) {
    sendJson(res, 400, { error: resolved.error });
    return;
  }
  const { target } = resolved;
  let source: string;
  try {
    source = await readFile(target, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${parsed.relativeFile}` });
    return;
  }
  const installed = await readInstalledPackages(root);
  const job = startAppJob({
    name: parsed.name,
    directions: NAVIGATION_DIRECTIONS,
    ask: ctx.ask,
    buildPrompt: (direction) =>
      buildNavigationPrompt({
        name: parsed.name,
        source,
        direction,
        filename: parsed.relativeFile,
        allowedImports: parsed.allowedImports,
        installed,
      }),
    validate: async (reply): Promise<CandidateValidation> => {
      const fail = (reason: string): CandidateValidation => ({ ok: false, reason });
      const files = parseCandidateFiles(reply, parsed.relativeFile);
      if (typeof files === 'string') return fail(files);
      for (const file of files) {
        const resolvedFile = await resolveSourceFile(root, file.relativeFile);
        if (!resolvedFile.ok) return fail(`${file.relativeFile}: ${resolvedFile.error}`);
      }
      const main = files.find((file) => file.relativeFile === parsed.relativeFile);
      if (!main) return fail(`reply must include ${parsed.relativeFile}`);
      const filesProblem = candidateFilesProblem(files, parsed.relativeFile);
      if (filesProblem) return fail(filesProblem);
      const extraFiles = files
        .filter((file) => file.relativeFile !== parsed.relativeFile)
        .map((file) => file.relativeFile);
      const check = validateLayoutCode({
        code: main.source,
        name: parsed.name,
        allowedImports: parsed.allowedImports,
        installed,
        filename: parsed.relativeFile,
        extraFiles,
        originalSource: source,
      });
      if (!check.ok) return fail(check.reason);
      for (const file of files) {
        if (file.relativeFile === parsed.relativeFile) continue;
        const extra = validateLayoutCode({
          code: file.source,
          name: parsed.name,
          allowedImports: parsed.allowedImports,
          installed,
          filename: file.relativeFile,
          extraFiles,
          requireComponent: false,
        });
        if (!extra.ok) return fail(`${file.relativeFile}: ${extra.reason}`);
      }
      return { ok: true, code: check.compiled, source: main.source, files: await captureBaseSources(root, files) };
    },
    ...jobLogHooks(ctx.log, 'app'),
  });
  const jobId = randomUUID();
  ctx.jobs.set(jobId, {
    kind: 'app',
    job,
    mainFile: parsed.relativeFile,
    target,
    source,
    name: parsed.name,
    request: 'Whole-app navigation',
  });
  sendJson(res, 200, { jobId });
}

// Called by /keep once it has found an app job and the version it names.
export async function keepApp(
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  entry: AppJobEntry,
  version: { source: string; direction: string },
): Promise<void> {
  const { root } = ctx;
  const versionFiles = (version as { files?: CandidateFileBase[] }).files;
  const files: CandidateFileBase[] =
    versionFiles && versionFiles.length > 0
      ? versionFiles
      : [{ relativeFile: entry.mainFile, source: version.source, baseSource: entry.source }];
  const targets: Array<{ relativeFile: string; content: string; baseSource: string | null; target: string }> = [];
  for (const file of files) {
    const resolved = await resolveSourceFile(root, file.relativeFile);
    if (!resolved.ok) {
      sendJson(res, 400, { error: `${file.relativeFile}: ${resolved.error}` });
      return;
    }
    const { target } = resolved;
    const { relativeFile, source, baseSource } = file;
    const content = baseSource === null ? withTrailingNewline(source) : matchFileFormat(baseSource, source);
    targets.push({ relativeFile, content, baseSource, target });
  }
  for (const file of targets) {
    let current: string | null = null;
    try {
      current = await readFile(file.target, 'utf8');
    } catch {
      current = null;
    }
    if (current !== file.baseSource) {
      sendJson(res, 409, {
        error: `${file.relativeFile} changed since the versions were made`,
      });
      return;
    }
  }
  const prClean = await ctx.checkPrClean(targets.map((file) => file.relativeFile));
  const temps: string[] = [];
  try {
    for (const file of targets) {
      const temp = `${file.target}.swipe-tmp-${randomUUID()}`;
      await writeFile(temp, file.content, 'utf8');
      temps.push(temp);
    }
  } catch (error) {
    await Promise.all(temps.map((temp) => unlink(temp).catch(() => {})));
    sendJson(res, 500, { error: `writing files failed: ${(error as Error).message}` });
    return;
  }
  const written: typeof targets = [];
  try {
    for (let index = 0; index < targets.length; index += 1) {
      await rename(temps[index], targets[index].target);
      written.push(targets[index]);
    }
  } catch (error) {
    for (const file of written) {
      if (file.baseSource === null) await unlink(file.target).catch(() => {});
      else await writeFile(file.target, file.baseSource, 'utf8').catch(() => {});
    }
    await Promise.all(temps.map((temp) => unlink(temp).catch(() => {})));
    sendJson(res, 500, { error: `writing files failed: ${(error as Error).message}` });
    return;
  }
  const relativeFiles = targets.map((file) => file.relativeFile);
  const diff = await gitDiff(root, relativeFiles);
  if (diff) console.log(diff);
  const pr = await ctx.recordPr(prClean, {
    kind: 'app',
    component: entry.name,
    request: entry.request,
    style: version.direction,
    files: targets.map(({ relativeFile, content }) => ({ relativeFile, content })),
    ...(ctx.deviceFor(req) ? { device: ctx.deviceFor(req) } : {}),
  });
  sendJson(res, 200, {
    file: relativeFiles[0],
    files: relativeFiles,
    diff,
    ...(pr ? { pullRequest: pr } : {}),
  });
}

export const handle = postRoutes({
  '/app/inspect': handleAppInspect,
  '/app/theme': handleAppTheme,
  '/app/navigation': handleAppNavigation,
});
