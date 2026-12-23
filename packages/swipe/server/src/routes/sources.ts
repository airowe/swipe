import type { IncomingMessage, ServerResponse } from 'node:http';
import { postRoutes, readJsonRequest, sendJson, type ServerContext } from '../http';
import type { MobbinPlatform, MobbinSearchInput, MobbinService } from '../mobbin';
import { MobbinError } from '../mobbinMcp';
import { LuceError, type LuceErrorCode, type LuceSearchInput } from '../luce';
import { OpenUiError, type OpenUiErrorCode, type OpenUiSearchInput } from '../openUi';
import {
  ReusablesError,
  type ReusablesErrorCode,
  type ReusablesKind,
  type ReusablesSearchInput,
} from '../reusables';

// Reference sources: Mobbin, Open UI, React Native Reusables and Luce.

const MAX_MOBBIN_QUERY_CHARS = 200;
const MAX_MOBBIN_LIMIT = 6;
const DEFAULT_MOBBIN_LIMIT = 4;
const MAX_MOBBIN_SCREEN_ID_CHARS = 200;
const DEFAULT_MOBBIN_RETRY_AFTER_SECONDS = 60;
const MOBBIN_PLATFORMS: readonly MobbinPlatform[] = ['ios', 'web'];
const MOBBIN_NOT_ENABLED = 'Mobbin is not enabled. Start the server with --mobbin.';
const MOBBIN_NOT_CONNECTED = "Mobbin is not connected. Run 'npx expo-swipe mobbin login' on the Mac.";
const MOBBIN_RATE_LIMITED = 'Mobbin rate limit reached. Try again later.';
const MAX_OPENUI_QUERY_CHARS = 200;
const MAX_OPENUI_CATEGORY_CHARS = 120;
const DEFAULT_OPENUI_LIMIT = 12;
const MAX_OPENUI_LIMIT = 24;
const MAX_REUSABLES_QUERY_CHARS = 200;
const DEFAULT_REUSABLES_LIMIT = 12;
const MAX_REUSABLES_LIMIT = 48;
const REUSABLES_KINDS: readonly ReusablesKind[] = ['component', 'block'];
const MAX_LUCE_QUERY_CHARS = 200;
const DEFAULT_LUCE_LIMIT = 12;
const MAX_LUCE_LIMIT = 24;

function parseMobbinSearch(body: unknown): MobbinSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = typeof record.query === 'string' ? record.query.trim() : '';
  if (!query) return 'query must be a non-empty string';
  if (query.length > MAX_MOBBIN_QUERY_CHARS) {
    return `query is too long (max ${MAX_MOBBIN_QUERY_CHARS} characters)`;
  }
  const platform = MOBBIN_PLATFORMS.find((candidate) => candidate === record.platform);
  if (!platform) return 'platform must be ios or web';
  const limit = record.limit ?? DEFAULT_MOBBIN_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_MOBBIN_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_MOBBIN_LIMIT}`;
  }
  return { query, platform, limit };
}

function parseMobbinImage(body: unknown): { screenId: string } | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const { screenId } = body as Record<string, unknown>;
  if (typeof screenId !== 'string' || !screenId || screenId.length > MAX_MOBBIN_SCREEN_ID_CHARS) {
    return `screenId must be a string of 1 to ${MAX_MOBBIN_SCREEN_ID_CHARS} characters`;
  }
  return { screenId };
}

function optionalText(record: Record<string, unknown>, key: string, max: number): string | undefined | { error: string } {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return { error: `${key} must be a string` };
  const text = value.trim();
  if (text.length > max) return { error: `${key} is too long (max ${max} characters)` };
  return text || undefined;
}

function parseOpenUiSearch(body: unknown): OpenUiSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = optionalText(record, 'query', MAX_OPENUI_QUERY_CHARS);
  if (typeof query === 'object') return query.error;
  const category = optionalText(record, 'category', MAX_OPENUI_CATEGORY_CHARS);
  if (typeof category === 'object') return category.error;
  const limit = record.limit ?? DEFAULT_OPENUI_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_OPENUI_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_OPENUI_LIMIT}`;
  }
  return { ...(query ? { query } : {}), ...(category ? { category } : {}), limit };
}

function parseReusablesSearch(body: unknown): ReusablesSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = optionalText(record, 'query', MAX_REUSABLES_QUERY_CHARS);
  if (typeof query === 'object') return query.error;
  const kind = REUSABLES_KINDS.find((candidate) => candidate === record.kind);
  if (record.kind !== undefined && !kind) return 'kind must be component or block';
  const limit = record.limit ?? DEFAULT_REUSABLES_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_REUSABLES_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_REUSABLES_LIMIT}`;
  }
  return { ...(query ? { query } : {}), ...(kind ? { kind } : {}), limit };
}

function parseLuceSearch(body: unknown): LuceSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = optionalText(record, 'query', MAX_LUCE_QUERY_CHARS);
  if (typeof query === 'object') return query.error;
  const limit = record.limit ?? DEFAULT_LUCE_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LUCE_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_LUCE_LIMIT}`;
  }
  return { ...(query ? { query } : {}), limit };
}

// Messages come from MobbinError, which never carries tokens or signed image URLs.
function sendMobbinError(res: ServerResponse, error: MobbinError): void {
  switch (error.code) {
    case 'not-connected':
      sendJson(res, 503, { error: MOBBIN_NOT_CONNECTED });
      return;
    case 'rate-limited':
      res.setHeader(
        'retry-after',
        String(Math.ceil(error.retryAfterSeconds ?? DEFAULT_MOBBIN_RETRY_AFTER_SECONDS)),
      );
      sendJson(res, 429, { error: MOBBIN_RATE_LIMITED });
      return;
    case 'auth':
    case 'failed':
      sendJson(res, 502, { error: error.message });
      return;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      error.code satisfies never;
      sendJson(res, 502, { error: error.message });
  }
}

function openUiErrorStatus(code: OpenUiErrorCode): number {
  switch (code) {
    case 'network':
    case 'invalid':
      return 502;
    case 'timeout':
      return 504;
    case 'not-found':
      return 404;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      code satisfies never;
      return 502;
  }
}

// An unknown snippet id is a bad request to /insert, /generate/screen or /redesign, not a missing route.
export function openUiInsertFailure(error: OpenUiError): { status: number; error: string } {
  if (error.code === 'not-found') return { status: 400, error: 'unknown Open UI snippet' };
  return { status: openUiErrorStatus(error.code), error: error.message };
}

function reusablesErrorStatus(code: ReusablesErrorCode): number {
  switch (code) {
    case 'network':
    case 'invalid':
      return 502;
    case 'timeout':
      return 504;
    case 'not-found':
      return 404;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      code satisfies never;
      return 502;
  }
}

// An unknown component name is a bad request to /insert, not a missing route.
export function reusablesInsertFailure(error: ReusablesError): { status: number; error: string } {
  if (error.code === 'not-found') return { status: 400, error: 'unknown React Native Reusables component' };
  return { status: reusablesErrorStatus(error.code), error: error.message };
}

function luceErrorStatus(code: LuceErrorCode): number {
  switch (code) {
    case 'network':
    case 'invalid':
      return 502;
    case 'timeout':
      return 504;
    case 'not-found':
      return 404;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      code satisfies never;
      return 502;
  }
}

// An unknown slug is a bad request to /insert, not a missing route.
export function luceInsertFailure(error: LuceError): { status: number; error: string } {
  if (error.code === 'not-found') return { status: 400, error: 'unknown Luce component' };
  return { status: luceErrorStatus(error.code), error: error.message };
}

async function withMobbin(
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  run: (service: MobbinService, body: unknown) => Promise<void>,
): Promise<void> {
  const { mobbin } = ctx;
  if (!mobbin) {
    req.resume();
    sendJson(res, 503, { error: MOBBIN_NOT_ENABLED });
    return;
  }
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  try {
    await run(mobbin, read.body);
  } catch (error) {
    if (error instanceof MobbinError) {
      sendMobbinError(res, error);
      return;
    }
    throw error;
  }
}

function handleMobbinSearch(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  return withMobbin(ctx, req, res, async (service, body) => {
    const input = parseMobbinSearch(body);
    if (typeof input === 'string') {
      sendJson(res, 400, { error: input });
      return;
    }
    const screens = await service.search(input);
    sendJson(res, 200, { screens });
  });
}

function handleMobbinImage(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  return withMobbin(ctx, req, res, async (service, body) => {
    const input = parseMobbinImage(body);
    if (typeof input === 'string') {
      sendJson(res, 400, { error: input });
      return;
    }
    const result = await service.image(input.screenId);
    if (!result) {
      sendJson(res, 404, { error: 'unknown Mobbin screen' });
      return;
    }
    const { image, screen } = result;
    sendJson(res, 200, {
      image: { base64: image.base64, mimeType: image.mimeType, width: image.width, height: image.height },
      inspiration: { appName: screen.appName, mobbinUrl: screen.mobbinUrl },
      ...(screen.title ? { title: screen.title } : {}),
    });
  });
}

async function handleOpenUiSearch(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const input = parseOpenUiSearch(read.body);
  if (typeof input === 'string') {
    sendJson(res, 400, { error: input });
    return;
  }
  try {
    const entries = await ctx.openUi.search(input);
    sendJson(res, 200, { entries });
  } catch (error) {
    if (!(error instanceof OpenUiError)) throw error;
    sendJson(res, openUiErrorStatus(error.code), { error: error.message });
  }
}

async function handleReusablesSearch(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const input = parseReusablesSearch(read.body);
  if (typeof input === 'string') {
    sendJson(res, 400, { error: input });
    return;
  }
  try {
    const entries = await ctx.reusables.search(input);
    sendJson(res, 200, { entries });
  } catch (error) {
    if (!(error instanceof ReusablesError)) throw error;
    sendJson(res, reusablesErrorStatus(error.code), { error: error.message });
  }
}

async function handleLuceSearch(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const input = parseLuceSearch(read.body);
  if (typeof input === 'string') {
    sendJson(res, 400, { error: input });
    return;
  }
  try {
    const entries = await ctx.luce.search(input);
    sendJson(res, 200, { entries });
  } catch (error) {
    if (!(error instanceof LuceError)) throw error;
    sendJson(res, luceErrorStatus(error.code), { error: error.message });
  }
}

export const handle = postRoutes({
  '/mobbin/search': handleMobbinSearch,
  '/mobbin/image': handleMobbinImage,
  '/openui/search': handleOpenUiSearch,
  '/reusables/search': handleReusablesSearch,
  '/luce/search': handleLuceSearch,
});
