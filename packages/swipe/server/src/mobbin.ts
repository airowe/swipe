import { withDeadline } from './deadline';
import { toInspiration } from './inspiration';
import {
  MobbinError,
  createMobbinToolCaller,
  type MobbinToolCaller,
  type MobbinToolContent,
  type MobbinToolResult,
} from './mobbinMcp';

const MAX_SCREENS = 6;
const REGISTRY_TTL_MS = 10 * 60_000;
const REGISTRY_CAP = 200;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_IMAGE_TIMEOUT_MS = 20_000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_IHDR = [0x49, 0x48, 0x44, 0x52];

export type MobbinPlatform = 'ios' | 'web';
export type MobbinPreview = { base64: string; mimeType: string };
export type MobbinScreenSummary = {
  id: string;
  appName: string;
  title?: string;
  mobbinUrl: string;
  preview?: MobbinPreview;
};
export type MobbinScreen = MobbinScreenSummary & { imageUrl: string; width?: number; height?: number };
export type MobbinImage = { base64: string; mimeType: string; width: number; height: number };
export type MobbinSearchInput = { query: string; platform: MobbinPlatform; limit: number };
export type MobbinService = {
  search(input: MobbinSearchInput): Promise<MobbinScreenSummary[]>;
  image(screenId: string): Promise<{ image: MobbinImage; screen: MobbinScreen } | null>;
};
export type MobbinServiceOptions = {
  tokenPath?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  callTool?: MobbinToolCaller;
  imageTimeoutMs?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function screenId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return nonEmptyString(value);
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function screenList(value: unknown): unknown[] | undefined {
  if (!isRecord(value)) return undefined;
  if (Array.isArray(value.screens)) return value.screens;
  if (Array.isArray(value.results)) return value.results;
  return undefined;
}

function rawScreens(result: MobbinToolResult): unknown[] {
  const structured = screenList(result.structuredContent);
  if (structured) return structured;
  const text = result.content?.find((block) => block.type === 'text' && typeof block.text === 'string')?.text;
  if (text === undefined) throw new MobbinError('failed', 'Mobbin returned no search results');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new MobbinError('failed', 'Mobbin returned search results in an unexpected format');
  }
  const screens = screenList(body);
  if (!screens) throw new MobbinError('failed', 'Mobbin returned search results in an unexpected format');
  return screens;
}

function toPreview(block: MobbinToolContent | undefined): MobbinPreview | undefined {
  const base64 = nonEmptyString(block?.data);
  const mimeType = nonEmptyString(block?.mimeType);
  return base64 && mimeType ? { base64, mimeType } : undefined;
}

function toScreen(raw: unknown, preview: MobbinPreview | undefined): MobbinScreen | null {
  if (!isRecord(raw)) return null;
  const id = screenId(raw.id ?? raw.screen_id);
  const inspiration = toInspiration(raw.app_name ?? raw.appName, raw.mobbin_url ?? raw.mobbinUrl);
  const imageUrl = nonEmptyString(raw.image_url ?? raw.imageUrl);
  if (!id || typeof inspiration === 'string' || !imageUrl) return null;
  const screen: MobbinScreen = { id, appName: inspiration.appName, mobbinUrl: inspiration.mobbinUrl, imageUrl };
  const title = nonEmptyString(raw.title);
  const width = positiveNumber(raw.width);
  const height = positiveNumber(raw.height);
  if (title) screen.title = title;
  if (width) screen.width = width;
  if (height) screen.height = height;
  if (preview) screen.preview = preview;
  return screen;
}

// Image blocks are paired with the raw screen list by position, before
// invalid entries are dropped, so one bad entry cannot shift the previews.
// Screens that all fail to parse mean Mobbin changed its fields, which must
// not look like a search with no matches.
export function parseMobbinSearchResult(result: MobbinToolResult): MobbinScreen[] {
  const images = (result.content ?? []).filter((block) => block.type === 'image');
  const raw = rawScreens(result);
  const screens: MobbinScreen[] = [];
  for (const [index, entry] of raw.entries()) {
    const screen = toScreen(entry, toPreview(images[index]));
    if (screen) screens.push(screen);
    if (screens.length === MAX_SCREENS) break;
  }
  if (raw.length > 0 && screens.length === 0) {
    throw new MobbinError('failed', 'Mobbin returned screens in an unexpected format');
  }
  return screens;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  return prefix.every((byte, index) => bytes[offset + index] === byte);
}

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || !startsWith(bytes, PNG_SIGNATURE) || !startsWith(bytes, PNG_IHDR, 12)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function hasNoLength(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
}

function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (hasNoLength(marker)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda || offset + 4 > bytes.length) return null;
    const length = view.getUint16(offset + 2);
    if (isStartOfFrame(marker)) {
      if (offset + 9 > bytes.length) return null;
      return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
    }
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

export function readImageDimensions(bytes: Uint8Array, mimeType: string): { width: number; height: number } | null {
  const type = mimeType.toLowerCase();
  const dimensions =
    type === 'image/png' ? readPngDimensions(bytes) : type === 'image/jpeg' ? readJpegDimensions(bytes) : null;
  return dimensions && dimensions.width > 0 && dimensions.height > 0 ? dimensions : null;
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {}
}

function imageFailure(reason: string): MobbinError {
  return new MobbinError('failed', `Could not use the Mobbin screen image: ${reason}`);
}

// The abort listener also stops a body whose stream is not tied to the fetch signal.
async function readCappedBody(response: Response, signal: AbortSignal): Promise<Uint8Array> {
  const tooLarge = () => imageFailure('it is larger than 4 MB');
  const body = response.body;
  if (!body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw tooLarge();
    return bytes;
  }
  const reader = body.getReader();
  const cancel = () => {
    reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw imageFailure('the download timed out');
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  return Buffer.concat(chunks);
}

// One deadline covers both the request and the body read.
async function downloadImage(imageUrl: string, fetchFn: typeof fetch, timeoutMs: number): Promise<MobbinImage> {
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    throw imageFailure('its address is not a valid URL');
  }
  if (url.protocol !== 'https:') throw imageFailure('its address is not https');
  return withDeadline(timeoutMs, (signal) => fetchImage(url, fetchFn, signal), () =>
    imageFailure('the download timed out'),
  );
}

// The image URL may be signed, so it never appears in an error message.
async function fetchImage(url: URL, fetchFn: typeof fetch, signal: AbortSignal): Promise<MobbinImage> {
  let response: Response;
  try {
    response = await fetchFn(url.href, { signal: signal as unknown as RequestInit['signal'] });
  } catch {
    throw imageFailure('Mobbin could not be reached');
  }
  if (response.status !== 200) {
    await discardBody(response);
    throw imageFailure(`the download failed (HTTP ${response.status})`);
  }
  const mimeType = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!IMAGE_TYPES.has(mimeType)) {
    await discardBody(response);
    throw imageFailure(`it is not a JPEG or PNG (${mimeType || 'no content type'})`);
  }
  const declaredLength = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
    await discardBody(response);
    throw imageFailure('it is larger than 4 MB');
  }
  let bytes: Uint8Array;
  try {
    bytes = await readCappedBody(response, signal);
  } catch (error) {
    if (error instanceof MobbinError) throw error;
    throw imageFailure('the download was interrupted');
  }
  const dimensions = readImageDimensions(bytes, mimeType);
  if (!dimensions) throw imageFailure(`it is not a valid ${mimeType === 'image/png' ? 'PNG' : 'JPEG'}`);
  return { base64: Buffer.from(bytes).toString('base64'), mimeType, ...dimensions };
}

function toSummary({ id, appName, title, mobbinUrl, preview }: MobbinScreen): MobbinScreenSummary {
  const summary: MobbinScreenSummary = { id, appName, mobbinUrl };
  if (title) summary.title = title;
  if (preview) summary.preview = preview;
  return summary;
}

export function createMobbinService(options: MobbinServiceOptions = {}): MobbinService {
  const fetchFn = options.fetchFn ?? fetch;
  const imageTimeoutMs = options.imageTimeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const registry = new Map<string, { screen: MobbinScreen; expiresAt: number }>();
  let caller: Promise<MobbinToolCaller> | null = options.callTool ? Promise.resolve(options.callTool) : null;

  // A failed connection is not cached, so a later login is picked up on the next call.
  function toolCaller(): Promise<MobbinToolCaller> {
    caller ??= createMobbinToolCaller({ tokenPath: options.tokenPath, fetchFn, now })
      .then(({ callTool }) => callTool)
      .catch((error: unknown) => {
        caller = null;
        throw error;
      });
    return caller;
  }

  function register(screens: MobbinScreen[]): void {
    const time = now();
    for (const [id, entry] of registry) {
      if (entry.expiresAt <= time) registry.delete(id);
    }
    // Previews are already with the client; keeping them would hold up to 200 images in memory.
    for (const { preview: _preview, ...screen } of screens) {
      registry.delete(screen.id);
      registry.set(screen.id, { screen, expiresAt: time + REGISTRY_TTL_MS });
    }
    for (const id of registry.keys()) {
      if (registry.size <= REGISTRY_CAP) break;
      registry.delete(id);
    }
  }

  return {
    async search({ query, platform, limit }) {
      const callTool = await toolCaller();
      const result = await callTool('search_screens', { query, platform, mode: 'standard', limit, image_format: 'jpg' });
      const screens = parseMobbinSearchResult(result);
      register(screens);
      return screens.map(toSummary);
    },

    async image(id) {
      const entry = registry.get(id);
      if (!entry) return null;
      if (entry.expiresAt <= now()) {
        registry.delete(id);
        return null;
      }
      const image = await downloadImage(entry.screen.imageUrl, fetchFn, imageTimeoutMs);
      return { image, screen: entry.screen };
    },
  };
}
