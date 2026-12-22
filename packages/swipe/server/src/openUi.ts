import { mkdir, readFile, stat, utimes } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from './atomicWrite';
import { withDeadline } from './deadline';
import { readImageDimensions } from './mobbin';

const RAW_BASE = 'https://raw.githubusercontent.com/21ar/open-ui/main/';
const SOURCE_BASE = 'https://github.com/21ar/open-ui/blob/main/';
export const OPEN_UI_CATALOG_URL = `${RAW_BASE}library/index/snippets.json`;

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const DEFAULT_CATALOG_TTL_MS = 24 * 60 * 60_000;
const DEFAULT_CATALOG_TIMEOUT_MS = 30_000;
const DEFAULT_ASSET_TIMEOUT_MS = 15_000;
const DEFAULT_RESOLVE_BUDGET_MS = 30_000;
const REFRESH_RETRY_MS = 5 * 60_000;
const MAX_CATALOG_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 512 * 1024;
const MAX_POSTER_BYTES = 4 * 1024 * 1024;
const MAX_GUIDE_BYTES = 256 * 1024;
const ID_PATTERN = /^\d{3}$/;
const IMAGE_FILE = /\.(png|jpe?g)$/i;
const MAX_TITLE = 200;
const MAX_APP = 120;
const MAX_CATEGORY = 120;
const MAX_DESCRIPTION = 1000;
const MAX_TAG = 60;
const MAX_TAGS = 30;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
const HAS_CONTROL_CHAR = /[\u0000-\u001f\u007f-\u009f]/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const UNREACHABLE = 'Could not reach Open UI';
const BROKEN_DOWNLOAD = 'The connection to Open UI broke before the download finished';
const NO_ANSWER = 'Open UI did not answer in time';
const NOT_JSON = 'Open UI returned a catalog that is not valid JSON';
const UNEXPECTED_FORMAT = 'Open UI returned a catalog in an unexpected format';
const NO_SNIPPETS = 'Open UI returned a catalog with no readable snippets';
const TOO_LARGE = 'Open UI sent a file larger than its size limit';
const UNKNOWN_SNIPPET = 'Unknown Open UI snippet';

export type OpenUiErrorCode = 'network' | 'timeout' | 'invalid' | 'not-found';

export class OpenUiError extends Error {
  readonly code: OpenUiErrorCode;

  constructor(code: OpenUiErrorCode, message: string) {
    super(message);
    this.name = 'OpenUiError';
    this.code = code;
  }
}

export type OpenUiPreview = { base64: string; mimeType: string };
export type OpenUiSearchInput = { query?: string; category?: string; limit?: number };
export type OpenUiSearchEntry = {
  id: string;
  title: string;
  app: string;
  category: string | null;
  tags: string[];
  description: string;
  preview?: OpenUiPreview;
};
export type OpenUiPoster = { base64: string; mimeType: string };
export type OpenUiReference = {
  id: string;
  title: string;
  app: string;
  url: string;
  description: string;
  guide?: string;
  swift?: string;
  poster?: OpenUiPoster;
};
export type OpenUiService = {
  search(input: OpenUiSearchInput): Promise<OpenUiSearchEntry[]>;
  reference(id: string): Promise<OpenUiReference>;
};
export type OpenUiServiceOptions = {
  fetchFn?: typeof fetch;
  now?: () => number;
  cacheDir?: string;
  catalogTtlMs?: number;
  catalogTimeoutMs?: number;
  assetTimeoutMs?: number;
  resolveBudgetMs?: number;
};
export type OpenUiRecord = {
  id: string;
  title: string;
  app: string;
  category: string | null;
  tags: string[];
  description: string;
  swift: string;
  previewFile?: string;
  posterFile?: string;
};

type MediaImage = { file: string; bytes?: number };
type Catalog = { records: OpenUiRecord[]; byId: Map<string, OpenUiRecord>; fetchedAt: number };
type FetchBytesInput = {
  fetchFn: typeof fetch;
  url: string;
  maxBytes: number;
  timeoutMs: number;
  parent?: AbortSignal;
};

export function openUiCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.SWIPE_OPENUI_CACHE_DIR;
  return override ? override : join(homedir(), '.swipe', 'openui');
}

export function openUiMediaUrl(file: string): string {
  return `${RAW_BASE}library/${file.split('/').map(encodeURIComponent).join('/')}`;
}

export function openUiGuideUrl(id: string): string {
  return `${RAW_BASE}guides/snippets/${id}/DESIGN.md`;
}

export function openUiSourceUrl(id: string): string {
  return `${SOURCE_BASE}guides/snippets/${id}/DESIGN.md`;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);
}

// The type comes from the bytes alone: real thumbnails are JPEGs saved under a .png name.
export function sniffImageType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, JPEG_SIGNATURE)) return 'image/jpeg';
  return null;
}

function toImage(bytes: Uint8Array): OpenUiPreview | undefined {
  const mimeType = sniffImageType(bytes);
  if (!mimeType || !readImageDimensions(bytes, mimeType)) return undefined;
  return { base64: Buffer.from(bytes).toString('base64'), mimeType };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return text === '' ? undefined : text;
}

function isSafeMediaFile(file: unknown): file is string {
  if (typeof file !== 'string' || !IMAGE_FILE.test(file)) return false;
  if (file.includes('\\') || HAS_CONTROL_CHAR.test(file) || file.startsWith('/')) return false;
  return file.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function isPositiveSize(bytes: number | undefined): bytes is number {
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0;
}

function toImages(media: unknown): MediaImage[] {
  if (!Array.isArray(media)) return [];
  return media.flatMap((entry): MediaImage[] => {
    if (!isRecord(entry) || !isSafeMediaFile(entry.file)) return [];
    return [{ file: entry.file, bytes: typeof entry.bytes === 'number' ? entry.bytes : undefined }];
  });
}

// Sizes rank the images only when every one is known; otherwise the list order stands.
function pickImages(images: readonly MediaImage[]): { previewFile?: string; posterFile?: string } {
  if (images.length === 0) return {};
  const ordered = images.every((image) => isPositiveSize(image.bytes))
    ? [...images].sort((a, b) => a.bytes! - b.bytes!)
    : images;
  return { previewFile: ordered[0]!.file, posterFile: ordered[ordered.length - 1]!.file };
}

function toTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = new Set<string>();
  for (const raw of value) {
    const tag = cleanText(raw, MAX_TAG);
    if (tag) tags.add(tag);
  }
  return [...tags].slice(0, MAX_TAGS);
}

// Code is kept verbatim: it is reference material for the model, never run or obeyed.
function toRecord(raw: unknown): OpenUiRecord | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return null;
  const title = cleanText(raw.title, MAX_TITLE);
  const app = cleanText(raw.app, MAX_APP);
  if (!title || !app) return null;
  const fields = isRecord(raw.fields) ? raw.fields : {};
  return {
    id: raw.id,
    title,
    app,
    category: cleanText(raw.Category, MAX_CATEGORY) ?? null,
    tags: toTags(raw.Interaction),
    description: cleanText(fields['Short Description'], MAX_DESCRIPTION) ?? '',
    swift: typeof fields.Code === 'string' && fields.Code.trim() !== '' ? fields.Code : '',
    ...pickImages(toImages(raw.media)),
  };
}

export function parseOpenUiCatalog(body: unknown): OpenUiRecord[] {
  if (!Array.isArray(body)) throw new OpenUiError('invalid', UNEXPECTED_FORMAT);
  const byId = new Map<string, OpenUiRecord>();
  for (const raw of body) {
    const record = toRecord(raw);
    if (record && !byId.has(record.id)) byId.set(record.id, record);
  }
  if (byId.size === 0) throw new OpenUiError('invalid', NO_SNIPPETS);
  return [...byId.values()];
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function matchTier(record: OpenUiRecord, query: string, words: readonly string[]): number | null {
  const title = record.title.toLowerCase();
  if (title === query) return 0;
  if (title.startsWith(query)) return 1;
  if (title.includes(query)) return 2;
  if (record.app.toLowerCase().includes(query)) return 3;
  if (record.tags.some((tag) => tag.toLowerCase().includes(query))) return 4;
  if (record.category?.toLowerCase().includes(query)) return 5;
  if (words.length < 2) return null;
  const haystack = [record.title, record.app, record.category ?? '', ...record.tags].join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word)) ? 6 : null;
}

function searchLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

export function searchOpenUiRecords(records: readonly OpenUiRecord[], input: OpenUiSearchInput): OpenUiRecord[] {
  const query = normalize(input.query ?? '');
  const category = normalize(input.category ?? '');
  const words = query === '' ? [] : query.split(' ');
  const ranked: { record: OpenUiRecord; tier: number }[] = [];
  for (const record of records) {
    if (category !== '' && record.category?.toLowerCase() !== category) continue;
    const tier = query === '' ? 0 : matchTier(record, query, words);
    if (tier !== null) ranked.push({ record, tier });
  }
  ranked.sort((a, b) => a.tier - b.tier || a.record.id.localeCompare(b.record.id));
  return ranked.slice(0, searchLimit(input.limit)).map(({ record }) => record);
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {}
}

// The abort listener also stops a body whose stream is not tied to the fetch signal.
async function readCappedBody(response: Response, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const body = response.body;
  if (!body) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new OpenUiError('invalid', TOO_LARGE);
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
      if (signal.aborted) throw new OpenUiError('timeout', NO_ANSWER);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new OpenUiError('invalid', TOO_LARGE);
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  return Buffer.concat(chunks);
}

async function requestBytes({ fetchFn, url, maxBytes }: FetchBytesInput, signal: AbortSignal): Promise<Buffer> {
  if (signal.aborted) throw new OpenUiError('timeout', NO_ANSWER);
  let response: Response;
  try {
    response = await fetchFn(url, { signal: signal as unknown as RequestInit['signal'], redirect: 'error' });
  } catch {
    throw new OpenUiError('network', UNREACHABLE);
  }
  if (response.status !== 200) {
    await discardBody(response);
    throw new OpenUiError('network', `Open UI request failed (HTTP ${response.status})`);
  }
  const declaredLength = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await discardBody(response);
    throw new OpenUiError('invalid', TOO_LARGE);
  }
  try {
    return await readCappedBody(response, maxBytes, signal);
  } catch (error) {
    if (error instanceof OpenUiError) throw error;
    throw new OpenUiError('network', BROKEN_DOWNLOAD);
  }
}

// Aborts when either signal does. AbortSignal.any is avoided: the package supports Node 20.
function linkedSignal(signal: AbortSignal, parent: AbortSignal | undefined): AbortSignal {
  if (!parent) return signal;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || parent.aborted) {
    abort();
  } else {
    signal.addEventListener('abort', abort, { once: true });
    parent.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
}

// One deadline covers both the request and the body read; a parent signal can end it sooner.
function fetchBytes(input: FetchBytesInput): Promise<Buffer> {
  return withDeadline(input.timeoutMs, (signal) => requestBytes(input, linkedSignal(signal, input.parent)), () =>
    new OpenUiError('timeout', NO_ANSWER),
  );
}

async function readCached(path: string): Promise<{ bytes: Buffer; mtimeMs: number } | null> {
  try {
    const [bytes, info] = await Promise.all([readFile(path), stat(path)]);
    return { bytes, mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

// The cache is an optimisation: a folder that cannot be written never fails a request.
async function writeCached(path: string, bytes: Uint8Array, timeMs: number): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFileAtomic(path, bytes);
    await utimes(path, timeMs / 1000, timeMs / 1000);
  } catch {}
}

function parseCatalogBytes(bytes: Uint8Array): OpenUiRecord[] {
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new OpenUiError('invalid', NOT_JSON);
  }
  return parseOpenUiCatalog(body);
}

function toCatalog(records: OpenUiRecord[], fetchedAt: number): Catalog {
  return { records, byId: new Map(records.map((record) => [record.id, record])), fetchedAt };
}

function toEntry(record: OpenUiRecord, preview: OpenUiPreview | undefined): OpenUiSearchEntry {
  const { id, title, app, category, tags, description } = record;
  const entry: OpenUiSearchEntry = { id, title, app, category, tags: [...tags], description };
  if (preview) entry.preview = preview;
  return entry;
}

function toReference(record: OpenUiRecord): OpenUiReference {
  const { id, title, app, description, swift } = record;
  const reference: OpenUiReference = { id, title, app, url: openUiSourceUrl(id), description };
  if (swift !== '') reference.swift = swift;
  return reference;
}

// A guide of only whitespace counts as missing.
function readGuide(bytes: Buffer): string | undefined {
  const text = bytes.toString('utf8');
  return text.trim() === '' ? undefined : text;
}

async function readCachedGuide(path: string): Promise<string | undefined> {
  const cached = await readCached(path);
  return cached && cached.bytes.byteLength <= MAX_GUIDE_BYTES ? readGuide(cached.bytes) : undefined;
}

async function readCachedImage(path: string, maxBytes: number): Promise<OpenUiPreview | undefined> {
  const cached = await readCached(path);
  return cached && cached.bytes.byteLength <= maxBytes ? toImage(cached.bytes) : undefined;
}

function unknownSnippet(): OpenUiError {
  return new OpenUiError('not-found', UNKNOWN_SNIPPET);
}

// Construction only records options: the cache and the network are first touched by a call.
export function createOpenUiService(options: OpenUiServiceOptions = {}): OpenUiService {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const cacheDir = options.cacheDir ?? openUiCacheDir();
  const catalogTtlMs = options.catalogTtlMs ?? DEFAULT_CATALOG_TTL_MS;
  const catalogTimeoutMs = options.catalogTimeoutMs ?? DEFAULT_CATALOG_TIMEOUT_MS;
  const assetTimeoutMs = options.assetTimeoutMs ?? DEFAULT_ASSET_TIMEOUT_MS;
  const resolveBudgetMs = options.resolveBudgetMs ?? DEFAULT_RESOLVE_BUDGET_MS;
  const catalogPath = join(cacheDir, 'snippets.json');
  const previews = new Map<string, OpenUiPreview>();
  let catalog: Catalog | null = null;
  let diskRead: Promise<void> | null = null;
  let refreshing: Promise<Catalog> | null = null;
  let retryAt = 0;

  function assetPath(id: string, name: 'preview' | 'poster' | 'DESIGN.md'): string {
    return join(cacheDir, 'assets', id, name);
  }

  // A copy that cannot be read or parsed is ignored; the next download replaces it.
  async function readDiskCatalog(): Promise<void> {
    const cached = await readCached(catalogPath);
    if (!cached || catalog) return;
    try {
      catalog = toCatalog(parseCatalogBytes(cached.bytes), cached.mtimeMs);
    } catch {}
  }

  async function refreshCatalog(): Promise<Catalog> {
    const bytes = await fetchBytes({
      fetchFn,
      url: OPEN_UI_CATALOG_URL,
      maxBytes: MAX_CATALOG_BYTES,
      timeoutMs: catalogTimeoutMs,
    });
    const fresh = toCatalog(parseCatalogBytes(bytes), now());
    catalog = fresh;
    await writeCached(catalogPath, bytes, fresh.fetchedAt);
    retryAt = 0;
    return fresh;
  }

  // A failed refresh falls back to the copy already held and waits before downloading again.
  async function loadCatalog(): Promise<Catalog> {
    diskRead ??= readDiskCatalog();
    await diskRead;
    const current = catalog;
    if (current && (now() - current.fetchedAt < catalogTtlMs || now() < retryAt)) return current;
    refreshing ??= refreshCatalog().finally(() => {
      refreshing = null;
    });
    try {
      return await refreshing;
    } catch (error) {
      if (!catalog) throw error;
      retryAt = now() + REFRESH_RETRY_MS;
      return catalog;
    }
  }

  // Failures are not cached, so the next call tries the download again.
  async function loadImage(
    path: string,
    file: string,
    maxBytes: number,
    parent?: AbortSignal,
  ): Promise<OpenUiPreview | undefined> {
    const fromDisk = await readCachedImage(path, maxBytes);
    if (fromDisk) return fromDisk;
    try {
      const url = openUiMediaUrl(file);
      const bytes = await fetchBytes({ fetchFn, url, maxBytes, timeoutMs: assetTimeoutMs, parent });
      const image = toImage(bytes);
      if (image) await writeCached(path, bytes, now());
      return image;
    } catch {
      return undefined;
    }
  }

  async function loadPreview(record: OpenUiRecord): Promise<OpenUiPreview | undefined> {
    if (!record.previewFile) return undefined;
    const known = previews.get(record.id);
    if (known) return known;
    const preview = await loadImage(assetPath(record.id, 'preview'), record.previewFile, MAX_PREVIEW_BYTES);
    if (preview) previews.set(record.id, preview);
    return preview;
  }

  // The text is kept unchanged: it is reference material for the model, never run or obeyed.
  async function loadGuide(id: string, parent: AbortSignal): Promise<string | undefined> {
    const path = assetPath(id, 'DESIGN.md');
    const fromDisk = await readCachedGuide(path);
    if (fromDisk) return fromDisk;
    try {
      const url = openUiGuideUrl(id);
      const bytes = await fetchBytes({ fetchFn, url, maxBytes: MAX_GUIDE_BYTES, timeoutMs: assetTimeoutMs, parent });
      const guide = readGuide(bytes);
      if (guide) await writeCached(path, bytes, now());
      return guide;
    } catch {
      return undefined;
    }
  }

  async function loadPoster(record: OpenUiRecord, parent: AbortSignal): Promise<OpenUiPoster | undefined> {
    if (!record.posterFile) return undefined;
    return loadImage(assetPath(record.id, 'poster'), record.posterFile, MAX_POSTER_BYTES, parent);
  }

  // Assets that settle before the budget runs out are kept; the rest are aborted and left out.
  async function resolveReference(
    id: string,
    signal: AbortSignal,
    found: (base: OpenUiReference) => void,
  ): Promise<OpenUiReference> {
    const record = (await loadCatalog()).byId.get(id);
    if (!record) throw unknownSnippet();
    const base = toReference(record);
    found(base);
    await Promise.all([
      loadGuide(id, signal).then((guide) => {
        if (guide !== undefined && !signal.aborted) base.guide = guide;
      }),
      loadPoster(record, signal).then((poster) => {
        if (poster && !signal.aborted) base.poster = poster;
      }),
    ]);
    return base;
  }

  // While a refresh is still pending, the copy already held answers with assets from disk only.
  async function staleReference(id: string): Promise<OpenUiReference | undefined> {
    const record = catalog?.byId.get(id);
    if (!record) return undefined;
    const reference = toReference(record);
    const [guide, poster] = await Promise.all([
      readCachedGuide(assetPath(id, 'DESIGN.md')),
      record.posterFile ? readCachedImage(assetPath(id, 'poster'), MAX_POSTER_BYTES) : undefined,
    ]);
    if (guide !== undefined) reference.guide = guide;
    if (poster) reference.poster = poster;
    return reference;
  }

  return {
    async search(input) {
      const { records } = await loadCatalog();
      const matches = searchOpenUiRecords(records, input);
      return Promise.all(matches.map(async (record) => toEntry(record, await loadPreview(record))));
    },

    // Only a missing catalog, an unknown id or a budget spent with no catalog copy holding the id fail the call.
    async reference(id) {
      if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw unknownSnippet();
      let partial: OpenUiReference | undefined;
      try {
        return await withDeadline(
          resolveBudgetMs,
          (signal) => resolveReference(id, signal, (base) => (partial = base)),
          () => new OpenUiError('timeout', NO_ANSWER),
        );
      } catch (error) {
        const timedOut = error instanceof OpenUiError && error.code === 'timeout';
        const fallback = timedOut ? (partial ?? (await staleReference(id))) : undefined;
        if (fallback) return fallback;
        throw error;
      }
    },
  };
}
