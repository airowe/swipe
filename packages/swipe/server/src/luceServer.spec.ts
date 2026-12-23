import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createSwipeServer, type SwipeServerOptions } from './server';
import {
  LuceError,
  type LuceErrorCode,
  type LuceSearchEntry,
  type LuceSearchInput,
  type LuceService,
} from './luce';

const ROOT = resolve(import.meta.dir, '../../../../example');
const TOKEN = 'swipe-test-token';
const SEARCH = '/luce/search';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const MAX_QUERY_CHARS = 200;
const LIMIT_ERROR = `limit must be an integer from 1 to ${MAX_LIMIT}`;

const ENTRY: LuceSearchEntry = {
  slug: 'stream-text',
  name: 'Stream Text',
  packageName: '@luce-ui/stream-text',
  description: 'Streams text in word by word.',
  docsUrl: 'https://luceui.dev/docs/stream-text',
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

type FakeService = LuceService & { searches: LuceSearchInput[] };

function fakeService(search: (input: LuceSearchInput) => Promise<LuceSearchEntry[]> = async () => [ENTRY]): FakeService {
  const searches: LuceSearchInput[] = [];
  return {
    searches,
    search: (input) => {
      searches.push(input);
      return search(input);
    },
    reference: () => Promise.reject(new Error('reference is not used by /luce/search')),
  };
}

describe('POST /luce/search', () => {
  it('requires the swipe token when auth is enabled', async () => {
    const service = fakeService();
    const base = await start({ token: TOKEN, luce: service });
    expect((await post(base, SEARCH, {})).status).toBe(401);
    expect((await post(base, SEARCH, {}, { 'x-swipe-token': 'wrong' })).status).toBe(401);
    expect((await post(base, SEARCH, {}, { 'x-swipe-token': TOKEN })).status).toBe(200);
    expect(service.searches).toHaveLength(1);
  });

  it('returns entries, trimming the query and defaulting the limit', async () => {
    const service = fakeService();
    const base = await start({ luce: service });

    const ok = await post(base, SEARCH, { query: '  stream  ' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ entries: [ENTRY] });

    const bodies: unknown[] = [{}, { query: '   ' }, { limit: 1 }, { query: 'text', limit: MAX_LIMIT }];
    for (const body of bodies) {
      expect((await post(base, SEARCH, body)).status).toBe(200);
    }

    expect(service.searches).toEqual([
      { query: 'stream', limit: DEFAULT_LIMIT },
      { limit: DEFAULT_LIMIT },
      { limit: DEFAULT_LIMIT },
      { limit: 1 },
      { query: 'text', limit: MAX_LIMIT },
    ]);
  });

  it('rejects invalid bodies with 400 before searching', async () => {
    const service = fakeService();
    const base = await start({ luce: service });
    const invalid: Array<[unknown, string]> = [
      [null, 'body must be a JSON object'],
      [[], 'body must be a JSON object'],
      ['stream', 'body must be a JSON object'],
      [{ query: 42 }, 'query must be a string'],
      [{ query: 'a'.repeat(MAX_QUERY_CHARS + 1) }, `query is too long (max ${MAX_QUERY_CHARS} characters)`],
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
    const cases: Array<{ error: LuceError; status: number }> = [
      { error: new LuceError('network', 'Could not reach Luce'), status: 502 },
      { error: new LuceError('invalid', 'Luce returned a catalog in an unexpected format'), status: 502 },
      { error: new LuceError('timeout', 'Luce did not answer in time'), status: 504 },
      { error: new LuceError('not-found', 'Unknown Luce component'), status: 404 },
      // A code added later without a route mapping still gets an answer.
      { error: new LuceError('surprise' as LuceErrorCode, 'Luce did something new'), status: 502 },
    ];
    for (const { error, status } of cases) {
      const base = await start({ luce: fakeService(() => Promise.reject(error)) });
      const response = await post(base, SEARCH, { query: 'stream' });
      expect({ code: error.code, status: response.status }).toEqual({ code: error.code, status });
      expect(await response.json()).toEqual({ error: error.message });
    }
  });
});
