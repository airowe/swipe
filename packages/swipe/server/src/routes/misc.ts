import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  BodyTooLargeError,
  gitDiff,
  postRoutes,
  readJsonRequest,
  readRawBody,
  sendJson,
  type ServerContext,
} from '../http';
import { removeUsage } from '../deleteUsage';
import { findUsage } from '../findUsage';
import { writeResolvedFile } from '../atomicWrite';
import { resolveInsideRoot, resolveSourceFile } from '../security';
import { parsePlace } from '../../../shared/usagePlace';
import { TranscribeError, type AudioFormat } from '../transcribe';
import { LinkScreenshotError, type LinkScreenshotResult } from '../linkScreenshot';
import { FigmaError, parseFigmaLink, type FigmaErrorCode, type FigmaFrameResult } from '../figma';

// Health, job polling, delete, voice transcription and link screenshots.

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const AUDIO_TYPES: Record<string, AudioFormat> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
};

function figmaStatus(code: FigmaErrorCode): number {
  switch (code) {
    case 'missing-token':
      return 503;
    case 'token-rejected':
      return 401;
    case 'no-access':
      return 403;
    case 'frame-not-found':
      return 404;
    case 'rate-limited':
      return 429;
    case 'timeout':
      return 504;
    case 'invalid-url':
      return 400;
    case 'too-large':
      return 413;
    case 'not-an-image':
    case 'failed':
      return 502;
  }
}

function handleHealth(ctx: ServerContext, res: ServerResponse): void {
  const { warm, total } = ctx.poolStatus();
  sendJson(res, 200, {
    ok: true,
    ready: total === 0 || warm >= total,
    warm,
    total,
    ...(ctx.mobbin ? { mobbin: true } : {}),
  });
}

function decodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

async function handleJob(ctx: ServerContext, jobId: string, since: number, res: ServerResponse): Promise<void> {
  const entry = ctx.jobs.get(jobId);
  if (!entry) {
    sendJson(res, 404, { error: 'unknown job' });
    return;
  }
  const snapshot = await entry.job.waitForVersions(since, ctx.pollTimeoutMs);
  sendJson(res, 200, { ...snapshot, versions: snapshot.versions.slice(since) });
}

async function handleDelete(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const record = (body ?? {}) as { relativeFile?: unknown; name?: unknown; usage?: unknown };
  if (typeof record.relativeFile !== 'string' || typeof record.name !== 'string') {
    sendJson(res, 400, { error: 'relativeFile and name are required' });
    return;
  }
  if (!(await resolveInsideRoot(root, record.relativeFile))) {
    sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
    return;
  }
  const place = record.usage === undefined ? null : parsePlace(record.usage);
  if (record.usage !== undefined && !place) {
    sendJson(res, 400, { error: 'usage must be a place the Swipe Babel plugin recorded' });
    return;
  }
  const placeFile = place ? await resolveSourceFile(root, place.relativeFile) : null;
  if (placeFile && !placeFile.ok) {
    sendJson(res, 400, { error: `usage: ${placeFile.error}` });
    return;
  }
  const search = await findUsage(root, record.relativeFile, record.name, place);
  if (!search.ok) {
    sendJson(res, 422, { error: search.reason });
    return;
  }
  const { relativeFile: usageFile, source, usage } = search.found;
  const resolvedUsage = await resolveSourceFile(root, usageFile);
  if (!resolvedUsage.ok) {
    sendJson(res, 400, { error: `usage: ${resolvedUsage.error}` });
    return;
  }
  const { target } = resolvedUsage;
  const result = removeUsage(source, usage);
  if (!result.ok) {
    sendJson(res, 422, { error: result.reason });
    return;
  }
  const prClean = await ctx.checkPrClean([usageFile]);
  const content = result.source;
  try {
    await writeResolvedFile(target, content);
  } catch (error) {
    sendJson(res, 500, { error: `writing ${usageFile} failed: ${(error as Error).message}` });
    return;
  }
  const diff = await gitDiff(root, usageFile);
  if (diff) console.log(diff);
  const pr = await ctx.recordPr(prClean, {
    kind: 'delete',
    component: record.name,
    request: 'Delete component usage',
    style: 'Delete',
    files: [{ relativeFile: usageFile, content }],
    ...(ctx.deviceFor(req) ? { device: ctx.deviceFor(req) } : {}),
  });
  sendJson(res, 200, { file: usageFile, diff, ...(pr ? { pullRequest: pr } : {}) });
}

async function handleTranscribe(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const contentType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const format = AUDIO_TYPES[contentType];
  if (!format) {
    sendJson(res, 400, {
      error: `audio content-type must be one of ${Object.keys(AUDIO_TYPES).join(', ')}`,
    });
    return;
  }
  let audio: Buffer;
  try {
    audio = await readRawBody(req, MAX_AUDIO_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      sendJson(res, 413, { error: 'audio too large (max 10 MB)' });
      return;
    }
    throw error;
  }
  if (audio.length === 0) {
    sendJson(res, 400, { error: 'audio body is empty' });
    return;
  }
  try {
    const result = await ctx.transcribe(audio, format);
    sendJson(res, 200, result);
  } catch (error) {
    if (error instanceof TranscribeError) {
      const status =
        error.code === 'missing-cli' || error.code === 'missing-model'
          ? 503
          : error.code === 'timeout'
            ? 504
            : 500;
      sendJson(res, status, { error: error.message });
      return;
    }
    throw error;
  }
}

async function handleScreenshot(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  if (typeof body !== 'object' || body === null) {
    sendJson(res, 400, { error: 'body must be a JSON object' });
    return;
  }
  const url = (body as Record<string, unknown>).url;
  if (typeof url !== 'string' || !url.trim()) {
    sendJson(res, 400, { error: 'url must be a string' });
    return;
  }
  const trimmedUrl = url.trim();
  const figmaLink = parseFigmaLink(trimmedUrl);
  if (figmaLink && !figmaLink.ok) {
    sendJson(res, 400, { error: figmaLink.message });
    return;
  }
  try {
    const result: LinkScreenshotResult | FigmaFrameResult = figmaLink
      ? await ctx.figma(figmaLink.link)
      : await ctx.screenshot(trimmedUrl);
    const notes = 'notes' in result && result.notes ? { notes: result.notes } : {};
    sendJson(res, 200, {
      image: {
        base64: result.base64,
        mimeType: result.mimeType,
        width: result.width,
        height: result.height,
      },
      url: result.url,
      durationMs: result.durationMs,
      ...notes,
    });
  } catch (error) {
    if (error instanceof FigmaError) {
      sendJson(res, figmaStatus(error.code), { error: error.message });
      return;
    }
    if (error instanceof LinkScreenshotError) {
      const status =
        error.code === 'invalid-url' || error.code === 'blocked-address'
          ? 400
          : error.code === 'missing-chrome'
            ? 503
            : error.code === 'timeout'
              ? 504
              : 502;
      sendJson(res, status, { error: error.message });
      return;
    }
    throw error;
  }
}

const handlePost = postRoutes({
  '/delete': handleDelete,
  '/transcribe': handleTranscribe,
  '/screenshot': handleScreenshot,
});

export async function handle(
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (req.method === 'GET' && url.pathname === '/health') {
    handleHealth(ctx, res);
    return true;
  }
  const jobMatch = /^\/jobs\/([^/]+)$/.exec(url.pathname);
  if (req.method === 'GET' && jobMatch) {
    const since = Math.max(0, Number.parseInt(url.searchParams.get('since') ?? '0', 10) || 0);
    const jobId = decodePathSegment(jobMatch[1]);
    if (jobId === null) sendJson(res, 400, { error: 'invalid request path' });
    else await handleJob(ctx, jobId, since, res);
    return true;
  }
  return handlePost(ctx, req, res, url);
}
