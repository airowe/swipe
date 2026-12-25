import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, relative, resolve, sep } from 'node:path';
import {
  gitDiff,
  postRoutes,
  readJsonRequest,
  sendJson,
  type ComponentJobEntry,
  type ServerContext,
} from '../http';
import { applyOpenUiReference } from '../insertJob';
import { OpenUiError } from '../openUi';
import { startRedesignJob, type RedesignRequest } from '../redesign';
import { writeFileAtomic } from '../atomicWrite';
import { matchFileFormat } from '../sourceText';
import { resolveInsideRoot, resolveSourceFile } from '../security';
import { countTokenUsage } from '../tokens';
import {
  MAX_ALLOWED_IMPORTS,
  MAX_COMPLAINT_CHARS,
  MAX_NAME_CHARS,
  MAX_REFERENCE_NOTES_CHARS,
  MAX_RELATIVE_FILE_CHARS,
  MAX_SIGNATURE_CHARS,
  MAX_SOURCE_CHARS,
  parseImage,
  parseInspiration,
  parseOpenUiSelection,
} from './fields';
import { keepApp } from './app';
import { keepInsert } from './insert';
import { keepScreen } from './screen';
import { openUiInsertFailure } from './sources';

const MAX_HISTORY_ENTRIES = 50;
const MAX_HISTORY_TEXT_CHARS = 4000;
const MAX_VERSIONS = 20;

function parseKeepRequest(body: unknown): { jobId: string; versionIndex: number } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.jobId !== 'string' || !record.jobId) return 'jobId must be a string';
  if (record.jobId.length > 200) return 'jobId is too long';
  if (typeof record.versionIndex !== 'number' || !Number.isInteger(record.versionIndex)) {
    return 'versionIndex must be an integer';
  }
  if (record.versionIndex < 0) return 'versionIndex must not be negative';
  return { jobId: record.jobId, versionIndex: record.versionIndex };
}

type ParsedRedesignRequest = Omit<RedesignRequest, 'openUi'> & { openUiId?: string };

function parseRequest(body: unknown): ParsedRedesignRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const strings = ['componentId', 'relativeFile', 'name', 'signature', 'complaint'] as const;
  for (const key of strings) {
    if (typeof record[key] !== 'string') return `${key} must be a string`;
  }
  if (!record.complaint || !(record.complaint as string).trim()) return 'complaint is required';
  const limits: Record<(typeof strings)[number], number> = {
    componentId: MAX_RELATIVE_FILE_CHARS,
    relativeFile: MAX_RELATIVE_FILE_CHARS,
    name: MAX_NAME_CHARS,
    signature: MAX_SIGNATURE_CHARS,
    complaint: MAX_COMPLAINT_CHARS,
  };
  for (const key of strings) {
    const limit = limits[key];
    if ((record[key] as string).length > limit) {
      return `${key} is too long (max ${limit} characters)`;
    }
  }
  if (!Array.isArray(record.allowedImports)) return 'allowedImports must be an array';
  if (record.allowedImports.length > MAX_ALLOWED_IMPORTS) {
    return `allowedImports is too long (max ${MAX_ALLOWED_IMPORTS})`;
  }
  if (!record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)) {
    return 'allowedImports must contain strings';
  }
  if (record.baseSource !== undefined && typeof record.baseSource !== 'string') {
    return 'baseSource must be a string';
  }
  if (typeof record.baseSource === 'string' && record.baseSource.length > MAX_SOURCE_CHARS) {
    return `baseSource is too long (max ${MAX_SOURCE_CHARS} characters)`;
  }
  const history = parseHistory(record.history);
  if (typeof history === 'string') return history;
  const versions = parseVersions(record.versions);
  if (typeof versions === 'string') return versions;
  const image = parseImage(record.image);
  if (typeof image === 'string') return image;
  if (record.addImage !== undefined && typeof record.addImage !== 'boolean') {
    return 'addImage must be a boolean';
  }
  if (record.referenceNotes !== undefined && typeof record.referenceNotes !== 'string') {
    return 'referenceNotes must be a string';
  }
  const referenceNotes =
    typeof record.referenceNotes === 'string' ? record.referenceNotes.trim() : undefined;
  if (referenceNotes && referenceNotes.length > MAX_REFERENCE_NOTES_CHARS) {
    return `referenceNotes is too long (max ${MAX_REFERENCE_NOTES_CHARS} characters)`;
  }
  const inspiration = parseInspiration(record.inspiration);
  if (typeof inspiration === 'string') return inspiration;
  if (inspiration && !image) return 'inspiration requires an image';
  if (inspiration && record.addImage === true) return 'inspiration cannot be combined with addImage';
  const openUi = parseOpenUiSelection(record.openUi);
  if (openUi && 'error' in openUi) return openUi.error;
  return {
    componentId: record.componentId as string,
    relativeFile: record.relativeFile as string,
    name: record.name as string,
    signature: record.signature as string,
    allowedImports: record.allowedImports as string[],
    complaint: (record.complaint as string).trim(),
    ...(typeof record.baseSource === 'string' ? { baseSource: record.baseSource } : {}),
    ...(history.length > 0 ? { history } : {}),
    ...(versions.length > 0 ? { versions } : {}),
    ...(image ? { image } : {}),
    ...(record.addImage === true ? { addImage: true } : {}),
    ...(referenceNotes ? { referenceNotes } : {}),
    ...(inspiration ? { inspiration } : {}),
    ...(openUi ? { openUiId: openUi.id } : {}),
  };
}

function parseHistory(value: unknown): NonNullable<RedesignRequest['history']> | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return 'history must be an array';
  if (value.length > MAX_HISTORY_ENTRIES) {
    return `history is too long (max ${MAX_HISTORY_ENTRIES} entries)`;
  }
  const entries: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return 'history entries must be objects';
    const record = entry as Record<string, unknown>;
    if (record.role !== 'user' && record.role !== 'assistant') return 'history role must be user or assistant';
    if (typeof record.text !== 'string') return 'history text must be a string';
    if (record.text.length > MAX_HISTORY_TEXT_CHARS) {
      return `history text is too long (max ${MAX_HISTORY_TEXT_CHARS} characters)`;
    }
    entries.push({ role: record.role, text: record.text });
  }
  return entries;
}

function parseVersions(value: unknown): NonNullable<RedesignRequest['versions']> | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return 'versions must be an array';
  if (value.length > MAX_VERSIONS) return `versions is too long (max ${MAX_VERSIONS})`;
  const entries: Array<{ direction: string; source: string }> = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return 'versions entries must be objects';
    const record = entry as Record<string, unknown>;
    if (typeof record.direction !== 'string' || typeof record.source !== 'string') {
      return 'versions need direction and source strings';
    }
    if (record.direction.length > MAX_NAME_CHARS) return 'version direction is too long';
    if (record.source.length > MAX_SOURCE_CHARS) return `version source is too long (max ${MAX_SOURCE_CHARS} characters)`;
    entries.push({ direction: record.direction, source: record.source });
  }
  return entries;
}

const ASSETS_OUTSIDE_ROOT = 'the assets folder must be inside the project root';

async function handleRedesign(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const parsed = parseRequest(body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const { openUiId, ...request } = parsed;
  const resolved = await resolveSourceFile(root, request.relativeFile);
  if (!resolved.ok) {
    sendJson(res, 400, { error: resolved.error });
    return;
  }
  const { target } = resolved;
  let source: string;
  try {
    source = await readFile(target, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
    return;
  }
  const jobId = randomUUID();
  let effectiveRequest: RedesignRequest = request;
  if (request.addImage && request.image) {
    const assetName = `swipe-image-${jobId.slice(0, 8)}.jpg`;
    const assetPath = resolve(root, 'assets', assetName);
    if (!(await resolveInsideRoot(root, `assets/${assetName}`))) {
      sendJson(res, 400, { error: ASSETS_OUTSIDE_ROOT });
      return;
    }
    let requirePath = relative(dirname(target), assetPath).split(sep).join('/');
    if (!requirePath.startsWith('.')) requirePath = `./${requirePath}`;
    effectiveRequest = {
      ...request,
      allowedImports: [...request.allowedImports, requirePath],
      asset: { relativePath: `assets/${assetName}`, requirePath },
    };
  }
  // Applied after the asset is chosen, so the poster is never written into the app as a photo.
  if (openUiId) {
    try {
      effectiveRequest = applyOpenUiReference(effectiveRequest, await ctx.openUi.reference(openUiId));
    } catch (error) {
      if (!(error instanceof OpenUiError)) throw error;
      const failure = openUiInsertFailure(error);
      sendJson(res, failure.status, { error: failure.error });
      return;
    }
  }
  const tokenContext = await ctx.tokenContextFor(request.relativeFile);
  ctx.jobs.set(jobId, {
    kind: 'component',
    job: startRedesignJob({
      source,
      request: effectiveRequest,
      ask: ctx.ask,
      ...(tokenContext ? { tokens: tokenContext } : {}),
      onDrop: (reason) => ctx.log(`[swipe] redesign candidate dropped: ${reason}`),
    }),
    request: effectiveRequest,
    target,
    source,
  });
  sendJson(res, 200, { jobId });
}

async function keepComponent(
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  entry: ComponentJobEntry,
  version: { source: string; direction: string },
): Promise<void> {
  const { root } = ctx;
  const safeTarget = await resolveInsideRoot(root, entry.request.relativeFile);
  if (!safeTarget || safeTarget !== entry.target) {
    sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
    return;
  }
  const current = await readFile(entry.target, 'utf8');
  if (current !== entry.source) {
    sendJson(res, 409, {
      error: `${entry.request.relativeFile} changed since the versions were made`,
    });
    return;
  }
  const assetBytes =
    entry.request.asset && entry.request.image
      ? Buffer.from(entry.request.image.base64, 'base64')
      : null;
  const assetTarget =
    entry.request.asset && assetBytes ? await resolveInsideRoot(root, entry.request.asset.relativePath) : undefined;
  if (assetTarget === null) {
    sendJson(res, 400, { error: ASSETS_OUTSIDE_ROOT });
    return;
  }
  const prClean = await ctx.checkPrClean([
    entry.request.relativeFile,
    ...(entry.request.asset && assetBytes ? [entry.request.asset.relativePath] : []),
  ]);
  const content = matchFileFormat(entry.source, version.source);
  let asset: string | undefined;
  if (entry.request.asset && assetBytes && assetTarget) {
    await mkdir(dirname(assetTarget), { recursive: true });
    await writeFileAtomic(assetTarget, assetBytes);
    asset = entry.request.asset.relativePath;
  }
  try {
    await writeFileAtomic(entry.target, content);
  } catch (error) {
    if (assetTarget) await unlink(assetTarget).catch(() => {});
    sendJson(res, 500, { error: `writing ${entry.request.relativeFile} failed: ${(error as Error).message}` });
    return;
  }
  const diff = await gitDiff(root, entry.request.relativeFile);
  if (diff) console.log(diff);
  const keepTokens = await ctx.tokenContextFor(entry.request.relativeFile);
  const tokenUsage = keepTokens ? countTokenUsage(version.source, keepTokens) : undefined;
  const pr = await ctx.recordPr(prClean, {
    kind: 'component',
    component: entry.request.name,
    request: entry.request.complaint,
    style: version.direction,
    files: [
      { relativeFile: entry.request.relativeFile, content },
      ...(asset && assetBytes ? [{ relativeFile: asset, content: assetBytes }] : []),
    ],
    ...(tokenUsage ? { tokenUsage } : {}),
    ...(ctx.deviceFor(req) ? { device: ctx.deviceFor(req) } : {}),
  });
  sendJson(res, 200, {
    file: entry.request.relativeFile,
    diff,
    ...(asset ? { asset } : {}),
    ...(tokenUsage ? { tokenUsage } : {}),
    ...(pr ? { pullRequest: pr } : {}),
  });
}

// /keep writes the chosen version of any job kind; each kind's writer lives with its feature.
async function handleKeep(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const parsed = parseKeepRequest(body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const entry = ctx.jobs.get(parsed.jobId);
  if (!entry) {
    sendJson(res, 404, { error: 'unknown job' });
    return;
  }
  const version = entry.job.snapshot().versions[parsed.versionIndex] as
    | (typeof entry.job.snapshot extends () => infer Snapshot
        ? Snapshot extends { versions: Array<infer Version> }
          ? Version
          : never
        : never)
    | undefined;
  if (!version) {
    sendJson(res, 400, { error: `unknown version index: ${parsed.versionIndex}` });
    return;
  }
  if (entry.kind === 'insert') {
    await keepInsert(ctx, req, res, entry, parsed.versionIndex);
    return;
  }
  if (entry.kind === 'screen') {
    await keepScreen(ctx, req, res, entry, parsed.versionIndex);
    return;
  }
  if (entry.kind === 'component') {
    await keepComponent(ctx, req, res, entry, version);
    return;
  }
  await keepApp(ctx, req, res, entry, version);
}

export const handle = postRoutes({
  '/redesign': handleRedesign,
  '/keep': handleKeep,
});
