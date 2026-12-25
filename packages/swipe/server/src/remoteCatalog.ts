import { readCached, writeCached } from './remoteFile';

export const CATALOG_TTL_MS = 24 * 60 * 60_000;
const REFRESH_RETRY_MS = 5 * 60_000;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

export type Catalog<R> = { records: R[]; byKey: Map<string, R>; fetchedAt: number };
export type RemoteCatalog<R> = {
  load: () => Promise<Catalog<R>>;
  held: () => Catalog<R> | null;
};
export type RemoteCatalogOptions<R> = {
  path: string;
  now: () => number;
  download: () => Promise<Buffer>;
  parse: (bytes: Uint8Array) => R[];
  keyOf: (record: R) => string;
};

export function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return text === '' ? undefined : text;
}

export function normalizeQuery(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function searchLimit(limit: number | undefined, fallback: number, max: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(limit)));
}

// Construction only records options: the cache and the network are first touched by load.
export function createRemoteCatalog<R>({ path, now, download, parse, keyOf }: RemoteCatalogOptions<R>): RemoteCatalog<R> {
  let catalog: Catalog<R> | null = null;
  let diskRead: Promise<void> | null = null;
  let refreshing: Promise<Catalog<R>> | null = null;
  let retryAt = 0;

  function toCatalog(records: R[], fetchedAt: number): Catalog<R> {
    return { records, byKey: new Map(records.map((record) => [keyOf(record), record])), fetchedAt };
  }

  // A copy that cannot be read or parsed is ignored; the next download replaces it.
  async function readDisk(): Promise<void> {
    const cached = await readCached(path);
    if (!cached || catalog) return;
    try {
      catalog = toCatalog(parse(cached.bytes), cached.mtimeMs);
    } catch {}
  }

  async function refresh(): Promise<Catalog<R>> {
    const bytes = await download();
    const fresh = toCatalog(parse(bytes), now());
    catalog = fresh;
    await writeCached(path, bytes, fresh.fetchedAt);
    retryAt = 0;
    return fresh;
  }

  return {
    // A failed refresh falls back to the copy already held and waits before downloading again.
    async load() {
      diskRead ??= readDisk();
      await diskRead;
      const current = catalog;
      if (current && (now() - current.fetchedAt < CATALOG_TTL_MS || now() < retryAt)) return current;
      refreshing ??= refresh().finally(() => {
        refreshing = null;
      });
      try {
        return await refreshing;
      } catch (error) {
        if (!catalog) throw error;
        retryAt = now() + REFRESH_RETRY_MS;
        return catalog;
      }
    },
    held: () => catalog,
  };
}
