import { homedir } from 'node:os';
import { join } from 'node:path';
import { withDeadline } from './deadline';
import {
  fetchCappedBytes,
  readCached,
  writeCached,
  type RemoteFileErrorFactory,
  type RemoteFileMessages,
} from './remoteFile';

const LUCE_BASE = 'https://luceui.dev/';
export const LUCE_CATALOG_URL = `${LUCE_BASE}llms.txt`;
const LUCE_MOTION_URL = `${LUCE_BASE}motion.md`;

// llms.txt is served as text/plain; motion.md and the prompts as text/markdown.
const TEXT_CONTENT_TYPES = ['text/plain', 'text/markdown'] as const;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const DEFAULT_CATALOG_TTL_MS = 24 * 60 * 60_000;
const REFRESH_RETRY_MS = 5 * 60_000;
const DEFAULT_CATALOG_TIMEOUT_MS = 10_000;
const DEFAULT_ASSET_TIMEOUT_MS = 10_000;
const DEFAULT_RESOLVE_BUDGET_MS = 20_000;
const MAX_CATALOG_BYTES = 64 * 1024;
const MAX_PROMPT_BYTES = 32 * 1024;
const MAX_MOTION_BYTES = 32 * 1024;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG_CHARS = 40;
const PACKAGE_SCOPE = '@luce-ui/';
const MAX_NAME = 120;
const MAX_DESCRIPTION = 1000;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
const COMPONENTS_HEADING = '## Components';
const SECTION_HEADING = /^#{1,2}\s/;
// dotAll lets a description keep a stray carriage return, which cleanText then flattens.
const COMPONENT_LINE = /^- \[([^\]]+)\]\(\/prompts\/([a-z0-9-]+)\.md\) \((@luce-ui\/[a-z0-9-]+)\)(?:: (.*))?$/s;

const UNREACHABLE = 'Could not reach Luce';
const BROKEN_DOWNLOAD = 'The connection to Luce broke before the download finished';
const NO_ANSWER = 'Luce did not answer in time';
const UNEXPECTED_FORMAT = 'Luce returned a catalog in an unexpected format';
const NO_COMPONENTS = 'Luce returned a catalog with no readable components';
const TOO_LARGE = 'Luce sent a file larger than its size limit';
const WRONG_TYPE = 'Luce sent a file in an unexpected format';
const UNKNOWN_COMPONENT = 'Unknown Luce component';

export type LuceErrorCode = 'network' | 'timeout' | 'invalid' | 'not-found';

export class LuceError extends Error {
  readonly code: LuceErrorCode;

  constructor(code: LuceErrorCode, message: string) {
    super(message);
    this.name = 'LuceError';
    this.code = code;
  }
}

export type LuceSearchInput = { query?: string; limit?: number };
export type LuceSearchEntry = { slug: string; name: string; packageName: string; description: string; docsUrl: string };
export type LuceReference = {
  slug: string;
  name: string;
  packageName: string;
  description: string;
  docsUrl: string;
  prompt?: string;
  motion?: string;
};
export type LuceService = {
  search(input: LuceSearchInput): Promise<LuceSearchEntry[]>;
  reference(slug: string): Promise<LuceReference>;
};
export type LuceServiceOptions = {
  fetchFn?: typeof fetch;
  now?: () => number;
  cacheDir?: string;
  catalogTtlMs?: number;
  catalogTimeoutMs?: number;
  assetTimeoutMs?: number;
  resolveBudgetMs?: number;
};
export type LuceRecord = { slug: string; name: string; packageName: string; description: string; docsUrl: string };

type Catalog = { records: LuceRecord[]; bySlug: Map<string, LuceRecord>; fetchedAt: number };

export function luceCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.SWIPE_LUCE_CACHE_DIR;
  return override ? override : join(homedir(), '.swipe', 'luce');
}

export function lucePromptUrl(slug: string): string {
  return `${LUCE_BASE}prompts/${slug}.md`;
}

export function luceDocsUrl(slug: string): string {
  return `${LUCE_BASE}components/${slug}`;
}

function isSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_SLUG_CHARS && SLUG_PATTERN.test(value);
}

function cleanText(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;
  const text = value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return text === '' ? undefined : text;
}

// The lines between the `## Components` heading and the next heading, or null when there is no such section.
function componentsSection(body: string): string[] | null {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((entry) => entry.trim() === COMPONENTS_HEADING);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((entry) => SECTION_HEADING.test(entry));
  return end === -1 ? rest : rest.slice(0, end);
}

function toRecord(match: RegExpExecArray): LuceRecord | null {
  const [, rawName, slug, packageName, rawDescription] = match;
  const name = cleanText(rawName, MAX_NAME);
  if (!name || !isSlug(slug) || packageName !== `${PACKAGE_SCOPE}${slug}`) return null;
  return {
    slug,
    name,
    packageName,
    description: cleanText(rawDescription, MAX_DESCRIPTION) ?? '',
    docsUrl: luceDocsUrl(slug),
  };
}

// A section with no line in the catalog grammar is a format change; lines that parse but fail checks are skipped.
export function parseLuceCatalog(body: string): LuceRecord[] {
  const section = componentsSection(body);
  const matches = (section ?? [])
    .map((entry) => COMPONENT_LINE.exec(entry.trimEnd()))
    .filter((match): match is RegExpExecArray => match !== null);
  if (matches.length === 0) throw new LuceError('invalid', UNEXPECTED_FORMAT);
  const bySlug = new Map<string, LuceRecord>();
  for (const match of matches) {
    const record = toRecord(match);
    if (record && !bySlug.has(record.slug)) bySlug.set(record.slug, record);
  }
  if (bySlug.size === 0) throw new LuceError('invalid', NO_COMPONENTS);
  return [...bySlug.values()];
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function matchTier(record: LuceRecord, query: string, words: readonly string[]): number | null {
  const name = record.name.toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (record.description.toLowerCase().includes(query)) return 3;
  const haystack = [record.name, record.slug, record.packageName, record.description].join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word)) ? 4 : null;
}

function searchLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

// Array.prototype.sort is stable, so equal tiers keep catalog order.
export function searchLuceRecords(records: readonly LuceRecord[], input: LuceSearchInput): LuceRecord[] {
  const query = normalize(input.query ?? '');
  const words = query === '' ? [] : query.split(' ');
  const ranked: { record: LuceRecord; tier: number }[] = [];
  for (const record of records) {
    const tier = query === '' ? 0 : matchTier(record, query, words);
    if (tier !== null) ranked.push({ record, tier });
  }
  ranked.sort((a, b) => a.tier - b.tier);
  return ranked.slice(0, searchLimit(input.limit)).map(({ record }) => record);
}

const LUCE_MESSAGES: RemoteFileMessages = {
  unreachable: UNREACHABLE,
  http: (status) => `Luce request failed (HTTP ${status})`,
  broken: BROKEN_DOWNLOAD,
  timeout: NO_ANSWER,
  tooLarge: TOO_LARGE,
  wrongType: WRONG_TYPE,
};

const luceError: RemoteFileErrorFactory = (code, message) => new LuceError(code, message);

function fetchText(
  fetchFn: typeof fetch,
  url: string,
  maxBytes: number,
  timeoutMs: number,
  parent?: AbortSignal,
): Promise<Buffer> {
  return fetchCappedBytes({
    fetchFn,
    url,
    maxBytes,
    timeoutMs,
    parent,
    makeError: luceError,
    messages: LUCE_MESSAGES,
    contentTypes: TEXT_CONTENT_TYPES,
  });
}

// Blank text counts as missing. Anything else is kept unchanged: it is reference material, never run or obeyed.
function readAssetText(bytes: Uint8Array): string | undefined {
  const text = Buffer.from(bytes).toString('utf8');
  return text.trim() === '' ? undefined : text;
}

function parseCatalogBytes(bytes: Uint8Array): LuceRecord[] {
  return parseLuceCatalog(Buffer.from(bytes).toString('utf8'));
}

function toCatalog(records: LuceRecord[], fetchedAt: number): Catalog {
  return { records, bySlug: new Map(records.map((record) => [record.slug, record])), fetchedAt };
}

function toEntry(record: LuceRecord): LuceSearchEntry {
  const { slug, name, packageName, description, docsUrl } = record;
  return { slug, name, packageName, description, docsUrl };
}

function unknownComponent(): LuceError {
  return new LuceError('not-found', UNKNOWN_COMPONENT);
}

// Construction only records options: the cache and the network are first touched by a call.
export function createLuceService(options: LuceServiceOptions = {}): LuceService {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const cacheDir = options.cacheDir ?? luceCacheDir();
  const catalogTtlMs = options.catalogTtlMs ?? DEFAULT_CATALOG_TTL_MS;
  const catalogTimeoutMs = options.catalogTimeoutMs ?? DEFAULT_CATALOG_TIMEOUT_MS;
  const assetTimeoutMs = options.assetTimeoutMs ?? DEFAULT_ASSET_TIMEOUT_MS;
  const resolveBudgetMs = options.resolveBudgetMs ?? DEFAULT_RESOLVE_BUDGET_MS;
  const catalogPath = join(cacheDir, 'llms.txt');
  const motionPath = join(cacheDir, 'motion.md');
  let catalog: Catalog | null = null;
  let diskRead: Promise<void> | null = null;
  let refreshing: Promise<Catalog> | null = null;
  let retryAt = 0;

  // A copy that cannot be read or parsed is ignored; the next download replaces it.
  async function readDiskCatalog(): Promise<void> {
    const cached = await readCached(catalogPath);
    if (!cached || catalog) return;
    try {
      catalog = toCatalog(parseCatalogBytes(cached.bytes), cached.mtimeMs);
    } catch {}
  }

  async function refreshCatalog(): Promise<Catalog> {
    const bytes = await fetchText(fetchFn, LUCE_CATALOG_URL, MAX_CATALOG_BYTES, catalogTimeoutMs);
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

  // A fresh disk copy answers without a request; a stale one answers when the download fails.
  // Failures are never written to the cache, so the next call downloads again.
  async function readAsset(
    path: string,
    url: string,
    maxBytes: number,
    parent?: AbortSignal,
  ): Promise<string | undefined> {
    const cached = await readCached(path);
    const onDisk = cached && cached.bytes.byteLength <= maxBytes ? readAssetText(cached.bytes) : undefined;
    if (cached && onDisk !== undefined && now() - cached.mtimeMs < catalogTtlMs) return onDisk;
    try {
      const bytes = await fetchText(fetchFn, url, maxBytes, assetTimeoutMs, parent);
      const text = readAssetText(bytes);
      if (text === undefined) return onDisk;
      await writeCached(path, bytes, now());
      return text;
    } catch {
      return onDisk;
    }
  }

  function readPrompt(slug: string, parent?: AbortSignal): Promise<string | undefined> {
    return readAsset(join(cacheDir, 'prompts', `${slug}.md`), lucePromptUrl(slug), MAX_PROMPT_BYTES, parent);
  }

  function readMotion(parent?: AbortSignal): Promise<string | undefined> {
    return readAsset(motionPath, LUCE_MOTION_URL, MAX_MOTION_BYTES, parent);
  }

  // Assets that settle before the budget runs out are kept; the rest are aborted and left out.
  async function resolveReference(
    slug: string,
    signal: AbortSignal,
    found: (base: LuceReference) => void,
  ): Promise<LuceReference> {
    const record = (await loadCatalog()).bySlug.get(slug);
    if (!record) throw unknownComponent();
    const base: LuceReference = toEntry(record);
    found(base);
    await Promise.all([
      readPrompt(slug, signal).then((prompt) => {
        if (prompt !== undefined && !signal.aborted) base.prompt = prompt;
      }),
      readMotion(signal).then((motion) => {
        if (motion !== undefined && !signal.aborted) base.motion = motion;
      }),
    ]);
    return base;
  }

  return {
    async search(input) {
      const { records } = await loadCatalog();
      return searchLuceRecords(records, input).map(toEntry);
    },

    // The slug is checked before any request, so no URL or path is ever built from an unsafe slug.
    // Only a missing catalog, an unknown slug or a budget spent with no catalog copy holding the slug fail the call.
    async reference(slug) {
      if (!isSlug(slug)) throw unknownComponent();
      let partial: LuceReference | undefined;
      try {
        return await withDeadline(
          resolveBudgetMs,
          (signal) => resolveReference(slug, signal, (base) => (partial = base)),
          () => new LuceError('timeout', NO_ANSWER),
        );
      } catch (error) {
        if (!(error instanceof LuceError && error.code === 'timeout')) throw error;
        if (partial) return partial;
        const record = catalog?.bySlug.get(slug);
        if (record) return toEntry(record);
        throw error;
      }
    },
  };
}
