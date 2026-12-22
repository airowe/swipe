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

const RAW_BASE = 'https://raw.githubusercontent.com/founded-labs/react-native-reusables/main/';
const DOCS_BASE = 'https://reactnativereusables.com/docs/';
export const REUSABLES_CATALOG_URL = `${RAW_BASE}apps/docs/registry/nativewind.json`;

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 48;
const DEFAULT_CATALOG_TTL_MS = 24 * 60 * 60_000;
const REFRESH_RETRY_MS = 5 * 60_000;
const DEFAULT_CATALOG_TIMEOUT_MS = 15_000;
const DEFAULT_ITEM_TIMEOUT_MS = 10_000;
const DEFAULT_RESOLVE_BUDGET_MS = 20_000;
const MAX_DEPENDENCIES = 3;
const SKIPPED_DEPENDENCIES: ReadonlySet<string> = new Set(['text', 'icon', 'native-only-animated-view']);
const MAX_CATALOG_BYTES = 512 * 1024;
const MAX_ITEM_BYTES = 64 * 1024;
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME_CHARS = 40;
const REGISTRY_DEPENDENCY_URL = /^https:\/\/reactnativereusables\.com\/r\/nativewind\/([a-z0-9-]+)\.json$/;
const PACKAGE_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9.^~<>=*-]+)?$/;
const EXCLUDED_PACKAGE = '@clerk/expo';
const HIDDEN_ITEMS: ReadonlySet<string> = new Set(['icon', 'native-only-animated-view']);
const KINDS: ReadonlyMap<unknown, ReusablesKind> = new Map([
  ['registry:ui', 'component'],
  ['registry:component', 'block'],
]);
const MAX_TITLE = 120;
const MAX_DESCRIPTION = 1000;
const MAX_PACKAGES = 20;
const MAX_PACKAGE_CHARS = 80;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

const UNREACHABLE = 'Could not reach React Native Reusables';
const BROKEN_DOWNLOAD = 'The connection to React Native Reusables broke before the download finished';
const NO_ANSWER = 'React Native Reusables did not answer in time';
const NOT_JSON = 'React Native Reusables returned a catalog that is not valid JSON';
const UNEXPECTED_FORMAT = 'React Native Reusables returned a catalog in an unexpected format';
const NO_COMPONENTS = 'React Native Reusables returned a catalog with no readable components';
const UNEXPECTED_ITEM = 'React Native Reusables returned an item in an unexpected format';
const TOO_LARGE = 'React Native Reusables sent a file larger than its size limit';
const UNKNOWN_COMPONENT = 'Unknown React Native Reusables component';

export type ReusablesKind = 'component' | 'block';
export type ReusablesErrorCode = 'network' | 'timeout' | 'invalid' | 'not-found';

export class ReusablesError extends Error {
  readonly code: ReusablesErrorCode;

  constructor(code: ReusablesErrorCode, message: string) {
    super(message);
    this.name = 'ReusablesError';
    this.code = code;
  }
}

export type ReusablesSearchInput = { query?: string; kind?: ReusablesKind; limit?: number };
export type ReusablesSearchEntry = {
  name: string;
  title: string;
  kind: ReusablesKind;
  description: string;
  dependencies: string[];
  docsUrl: string;
};
export type ReusablesDependencySource = { name: string; source: string };
export type ReusablesReference = {
  name: string;
  title: string;
  kind: ReusablesKind;
  description: string;
  docsUrl: string;
  source: string;
  dependencySources: ReusablesDependencySource[];
  packages: string[];
};
export type ReusablesService = {
  search(input: ReusablesSearchInput): Promise<ReusablesSearchEntry[]>;
  reference(name: string): Promise<ReusablesReference>;
};
export type ReusablesServiceOptions = {
  fetchFn?: typeof fetch;
  now?: () => number;
  cacheDir?: string;
  catalogTtlMs?: number;
  catalogTimeoutMs?: number;
  itemTimeoutMs?: number;
  resolveBudgetMs?: number;
};
// `dependencies` holds every npm package the item lists; `packages` is the capped list shown to the model.
export type ReusablesRecord = {
  name: string;
  title: string;
  kind: ReusablesKind;
  description: string;
  dependencies: string[];
  registryDependencies: string[];
  packages: string[];
  docsUrl: string;
};

type Catalog = { records: ReusablesRecord[]; byName: Map<string, ReusablesRecord>; fetchedAt: number };

export function reusablesCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.SWIPE_REUSABLES_CACHE_DIR;
  return override ? override : join(homedir(), '.swipe', 'reusables');
}

export function reusablesItemUrl(name: string): string {
  return `${RAW_BASE}apps/docs/public/r/nativewind/${name}.json`;
}

export function reusablesDocsUrl(name: string, kind: ReusablesKind): string {
  return kind === 'component' ? `${DOCS_BASE}components/${name}` : `${DOCS_BASE}blocks/authentication/${name}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isItemName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_NAME_CHARS && NAME_PATTERN.test(value);
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return text === '' ? undefined : text;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function dependsOnExcludedPackage(dependencies: readonly string[]): boolean {
  return dependencies.some((entry) => entry === EXCLUDED_PACKAGE || entry.startsWith(`${EXCLUDED_PACKAGE}@`));
}

function registryDependencyName(entry: string): string | null {
  const name = REGISTRY_DEPENDENCY_URL.exec(entry)?.[1] ?? entry;
  return isItemName(name) ? name : null;
}

function toRegistryDependencies(value: unknown): string[] {
  const names = new Set<string>();
  for (const entry of strings(value)) {
    const name = registryDependencyName(entry);
    if (name) names.add(name);
  }
  return [...names];
}

// A name that would have to be cut to fit is dropped: a shortened package name names another package.
function toPackageNames(dependencies: readonly string[]): string[] {
  const kept = dependencies.filter((entry) => entry.length <= MAX_PACKAGE_CHARS && PACKAGE_PATTERN.test(entry));
  return [...new Set(kept)];
}

function toRecord(raw: unknown): ReusablesRecord | null {
  if (!isRecord(raw) || !isItemName(raw.name) || HIDDEN_ITEMS.has(raw.name)) return null;
  const kind = KINDS.get(raw.type);
  const title = cleanText(raw.title, MAX_TITLE);
  const rawDependencies = strings(raw.dependencies);
  if (!kind || !title || dependsOnExcludedPackage(rawDependencies)) return null;
  const dependencies = toPackageNames(rawDependencies);
  return {
    name: raw.name,
    title,
    kind,
    description: cleanText(raw.description, MAX_DESCRIPTION) ?? '',
    dependencies,
    registryDependencies: toRegistryDependencies(raw.registryDependencies),
    packages: dependencies.slice(0, MAX_PACKAGES),
    docsUrl: reusablesDocsUrl(raw.name, kind),
  };
}

export function parseReusablesCatalog(body: unknown): ReusablesRecord[] {
  if (!isRecord(body) || !Array.isArray(body.items)) throw new ReusablesError('invalid', UNEXPECTED_FORMAT);
  const byName = new Map<string, ReusablesRecord>();
  for (const raw of body.items) {
    const record = toRecord(raw);
    if (record && !byName.has(record.name)) byName.set(record.name, record);
  }
  if (byName.size === 0) throw new ReusablesError('invalid', NO_COMPONENTS);
  return [...byName.values()];
}

// Helpers are left out: they add little reference value for the budget they cost.
export function pickDependencies(names: readonly string[]): string[] {
  const eligible = names.filter((name) => isItemName(name) && !SKIPPED_DEPENDENCIES.has(name));
  return [...new Set(eligible)].slice(0, MAX_DEPENDENCIES);
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function matchTier(record: ReusablesRecord, query: string, words: readonly string[]): number | null {
  const title = record.title.toLowerCase();
  if (title === query) return 0;
  if (title.startsWith(query)) return 1;
  if (title.includes(query)) return 2;
  if (record.name.includes(query)) return 3;
  if (record.description.toLowerCase().includes(query)) return 4;
  if (words.length < 2) return null;
  const haystack = [record.name, record.title, record.description].join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word)) ? 5 : null;
}

function searchLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

// Array.prototype.sort is stable, so equal tiers keep catalog order.
export function searchReusablesRecords(
  records: readonly ReusablesRecord[],
  input: ReusablesSearchInput,
): ReusablesRecord[] {
  const query = normalize(input.query ?? '');
  const words = query === '' ? [] : query.split(' ');
  const ranked: { record: ReusablesRecord; tier: number }[] = [];
  for (const record of records) {
    if (input.kind && record.kind !== input.kind) continue;
    const tier = query === '' ? 0 : matchTier(record, query, words);
    if (tier !== null) ranked.push({ record, tier });
  }
  ranked.sort((a, b) => a.tier - b.tier);
  return ranked.slice(0, searchLimit(input.limit)).map(({ record }) => record);
}

const REUSABLES_MESSAGES: RemoteFileMessages = {
  unreachable: UNREACHABLE,
  http: (status) => `React Native Reusables request failed (HTTP ${status})`,
  broken: BROKEN_DOWNLOAD,
  timeout: NO_ANSWER,
  tooLarge: TOO_LARGE,
};

const reusablesError: RemoteFileErrorFactory = (code, message) => new ReusablesError(code, message);

function fetchBytes(
  fetchFn: typeof fetch,
  url: string,
  maxBytes: number,
  timeoutMs: number,
  parent?: AbortSignal,
): Promise<Buffer> {
  return fetchCappedBytes({ fetchFn, url, maxBytes, timeoutMs, parent, makeError: reusablesError, messages: REUSABLES_MESSAGES });
}

function parseJson(bytes: Uint8Array, message: string): unknown {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new ReusablesError('invalid', message);
  }
}

function parseCatalogBytes(bytes: Uint8Array): ReusablesRecord[] {
  return parseReusablesCatalog(parseJson(bytes, NOT_JSON));
}

function isSourceFile(file: unknown): file is { content: string } {
  return isRecord(file) && KINDS.has(file.type) && typeof file.content === 'string' && file.content.trim() !== '';
}

// The source is kept verbatim: it is reference material for the model, never run or obeyed.
function parseReusablesItem(body: unknown, name: string): string {
  const file = isRecord(body) && body.name === name && Array.isArray(body.files) ? body.files.find(isSourceFile) : undefined;
  if (!file) throw new ReusablesError('invalid', UNEXPECTED_ITEM);
  return file.content;
}

function parseItemBytes(bytes: Uint8Array, name: string): string {
  return parseReusablesItem(parseJson(bytes, UNEXPECTED_ITEM), name);
}

function tryParseItemBytes(bytes: Uint8Array, name: string): string | undefined {
  try {
    return parseItemBytes(bytes, name);
  } catch {
    return undefined;
  }
}

function settledDependencies(names: readonly string[], sources: ReadonlyMap<string, string>): ReusablesDependencySource[] {
  return names.flatMap((name) => {
    const source = sources.get(name);
    return source === undefined ? [] : [{ name, source }];
  });
}

function toCatalog(records: ReusablesRecord[], fetchedAt: number): Catalog {
  return { records, byName: new Map(records.map((record) => [record.name, record])), fetchedAt };
}

function toEntry(record: ReusablesRecord): ReusablesSearchEntry {
  const { name, title, kind, description, registryDependencies, docsUrl } = record;
  return { name, title, kind, description, dependencies: [...registryDependencies], docsUrl };
}

function toReference(record: ReusablesRecord, source: string): ReusablesReference {
  const { name, title, kind, description, docsUrl, packages } = record;
  return { name, title, kind, description, docsUrl, source, dependencySources: [], packages: [...packages] };
}

function unknownComponent(): ReusablesError {
  return new ReusablesError('not-found', UNKNOWN_COMPONENT);
}

// Construction only records options: the cache and the network are first touched by a call.
export function createReusablesService(options: ReusablesServiceOptions = {}): ReusablesService {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const cacheDir = options.cacheDir ?? reusablesCacheDir();
  const catalogTtlMs = options.catalogTtlMs ?? DEFAULT_CATALOG_TTL_MS;
  const catalogTimeoutMs = options.catalogTimeoutMs ?? DEFAULT_CATALOG_TIMEOUT_MS;
  const itemTimeoutMs = options.itemTimeoutMs ?? DEFAULT_ITEM_TIMEOUT_MS;
  const resolveBudgetMs = options.resolveBudgetMs ?? DEFAULT_RESOLVE_BUDGET_MS;
  const catalogPath = join(cacheDir, 'nativewind.json');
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
    const bytes = await fetchBytes(fetchFn, REUSABLES_CATALOG_URL, MAX_CATALOG_BYTES, catalogTimeoutMs);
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

  function itemPath(name: string): string {
    return join(cacheDir, 'items', `${name}.json`);
  }

  async function readCachedItem(name: string): Promise<string | undefined> {
    const cached = await readCached(itemPath(name));
    return cached ? tryParseItemBytes(cached.bytes, name) : undefined;
  }

  // A fresh disk copy answers without a request; a stale one answers only when the download fails.
  async function loadItem(name: string, parent?: AbortSignal): Promise<string> {
    const path = itemPath(name);
    const cached = await readCached(path);
    const fromDisk = cached ? tryParseItemBytes(cached.bytes, name) : undefined;
    if (cached && fromDisk !== undefined && now() - cached.mtimeMs < catalogTtlMs) return fromDisk;
    try {
      const bytes = await fetchBytes(fetchFn, reusablesItemUrl(name), MAX_ITEM_BYTES, itemTimeoutMs, parent);
      const source = parseItemBytes(bytes, name);
      await writeCached(path, bytes, now());
      return source;
    } catch (error) {
      if (fromDisk !== undefined) return fromDisk;
      throw error;
    }
  }

  // Dependencies that settle before the budget runs out are kept; the rest are aborted and left out.
  async function resolveReference(
    name: string,
    signal: AbortSignal,
    found: (base: ReusablesReference) => void,
  ): Promise<ReusablesReference> {
    const record = (await loadCatalog()).byName.get(name);
    if (!record) throw unknownComponent();
    const base = toReference(record, await loadItem(name, signal));
    found(base);
    const dependencies = pickDependencies(record.registryDependencies);
    const sources = new Map<string, string>();
    await Promise.all(
      dependencies.map(async (dependency) => {
        try {
          const source = await loadItem(dependency, signal);
          if (signal.aborted) return;
          sources.set(dependency, source);
          base.dependencySources = settledDependencies(dependencies, sources);
        } catch {}
      }),
    );
    return base;
  }

  // Once the budget is spent, only the disk copy of the main item can still answer.
  async function cachedReference(name: string): Promise<ReusablesReference | undefined> {
    const record = catalog?.byName.get(name);
    if (!record) return undefined;
    const source = await readCachedItem(name);
    return source === undefined ? undefined : toReference(record, source);
  }

  return {
    async search(input) {
      const { records } = await loadCatalog();
      return searchReusablesRecords(records, input).map(toEntry);
    },

    // The name is checked before any request, so no URL or path is ever built from an unsafe name.
    async reference(name) {
      if (!isItemName(name)) throw unknownComponent();
      let partial: ReusablesReference | undefined;
      try {
        return await withDeadline(
          resolveBudgetMs,
          (signal) => resolveReference(name, signal, (base) => (partial = base)),
          () => new ReusablesError('timeout', NO_ANSWER),
        );
      } catch (error) {
        const timedOut = error instanceof ReusablesError && error.code === 'timeout';
        const fallback = timedOut ? (partial ?? (await cachedReference(name))) : undefined;
        if (fallback) return fallback;
        throw error;
      }
    },
  };
}
