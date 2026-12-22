import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createSwipeServer, type SwipeServerOptions } from './server';
import {
  OpenUiError,
  type OpenUiErrorCode,
  type OpenUiSearchEntry,
  type OpenUiSearchInput,
  type OpenUiService,
} from './openUi';

const ROOT = resolve(import.meta.dir, '../../../../example');
const TOKEN = 'swipe-test-token';
const SEARCH = '/openui/search';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const MAX_QUERY_CHARS = 200;
const MAX_CATEGORY_CHARS = 120;
const LIMIT_ERROR = `limit must be an integer from 1 to ${MAX_LIMIT}`;

const ENTRY: OpenUiSearchEntry = {
  id: '119',
  title: 'Sheet Picker',
  app: 'Maps',
  category: 'Sheets',
  tags: ['sheet', 'picker'],
  description: 'A bottom sheet picker',
  preview: { base64: 'cHJldmlldw==', mimeType: 'image/png' },
};

const servers: Array<{ close: () => void }> = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function start(extra: Partial<SwipeServerOptions> = {}) {
  const server = createSwipeServer({ root: ROOT, ask: () => Promise.resolve(''), pollTimeoutMs: 50, ...extra });
  servers.push({ close: () => server.close() });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

type FakeService = OpenUiService & { searches: OpenUiSearchInput[] };

function fakeService(search: (input: OpenUiSearchInput) => Promise<OpenUiSearchEntry[]> = async () => [ENTRY]): FakeService {
  const searches: OpenUiSearchInput[] = [];
  return {
    searches,
    search: (input) => {
      searches.push(input);
      return search(input);
    },
    reference: () => Promise.reject(new Error('reference is not used by /openui/search')),
  };
}

describe('POST /openui/search', () => {
  it('requires the swipe token when auth is enabled', async () => {
    const service = fakeService();
    const base = await start({ token: TOKEN, openUi: service });
    expect((await post(base, SEARCH, {})).status).toBe(401);
    expect((await post(base, SEARCH, {}, { 'x-swipe-token': 'wrong' })).status).toBe(401);
    expect((await post(base, SEARCH, {}, { 'x-swipe-token': TOKEN })).status).toBe(200);
    expect(service.searches).toHaveLength(1);
  });

  it('returns entries, trimming query and category and defaulting the limit', async () => {
    const service = fakeService();
    const base = await start({ openUi: service });

    const ok = await post(base, SEARCH, { query: '  sheet  ', category: '  Sheets ' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ entries: [ENTRY] });

    const empty = await post(base, SEARCH, {});
    expect(empty.status).toBe(200);

    const blank = await post(base, SEARCH, { query: '   ', category: '' });
    expect(blank.status).toBe(200);

    const max = await post(base, SEARCH, { query: 'picker', limit: MAX_LIMIT });
    expect(max.status).toBe(200);

    expect(service.searches).toEqual([
      { query: 'sheet', category: 'Sheets', limit: DEFAULT_LIMIT },
      { limit: DEFAULT_LIMIT },
      { limit: DEFAULT_LIMIT },
      { query: 'picker', limit: MAX_LIMIT },
    ]);
  });

  it('rejects invalid bodies with 400 before searching', async () => {
    const service = fakeService();
    const base = await start({ openUi: service });
    const invalid: Array<[unknown, string]> = [
      [null, 'body must be a JSON object'],
      [[], 'body must be a JSON object'],
      ['sheet', 'body must be a JSON object'],
      [{ query: 42 }, 'query must be a string'],
      [{ query: 'a'.repeat(MAX_QUERY_CHARS + 1) }, `query is too long (max ${MAX_QUERY_CHARS} characters)`],
      [{ category: ['Sheets'] }, 'category must be a string'],
      [{ category: 'c'.repeat(MAX_CATEGORY_CHARS + 1) }, `category is too long (max ${MAX_CATEGORY_CHARS} characters)`],
      [{ limit: 0 }, LIMIT_ERROR],
      [{ limit: MAX_LIMIT + 1 }, LIMIT_ERROR],
      [{ limit: 2.5 }, LIMIT_ERROR],
      [{ limit: '3' }, LIMIT_ERROR],
    ];
    for (const [body, error] of invalid) {
      const response = await post(base, SEARCH, body);
      expect({ body, status: response.status }).toEqual({ body, status: 400 });
      expect(await response.json()).toEqual({ error });
    }
    expect(service.searches).toEqual([]);
  });

  it('maps network and invalid to 502, timeout to 504 and not-found to 404', async () => {
    const cases: Array<{ error: OpenUiError; status: number }> = [
      { error: new OpenUiError('network', 'Could not reach Open UI'), status: 502 },
      { error: new OpenUiError('invalid', 'Open UI returned a catalog in an unexpected format'), status: 502 },
      { error: new OpenUiError('timeout', 'Open UI did not answer in time'), status: 504 },
      { error: new OpenUiError('not-found', 'Unknown Open UI snippet'), status: 404 },
      // A code added later without a route mapping still gets an answer.
      { error: new OpenUiError('surprise' as OpenUiErrorCode, 'Open UI did something new'), status: 502 },
    ];
    for (const { error, status } of cases) {
      const base = await start({ openUi: fakeService(() => Promise.reject(error)) });
      const response = await post(base, SEARCH, { query: 'sheet' });
      expect({ code: error.code, status: response.status }).toEqual({ code: error.code, status });
      expect(await response.json()).toEqual({ error: error.message });
    }
  });
});
