import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createSwipeServer, type SwipeServerOptions } from './server';
import {
  ReusablesError,
  type ReusablesErrorCode,
  type ReusablesSearchEntry,
  type ReusablesSearchInput,
  type ReusablesService,
} from './reusables';

const ROOT = resolve(import.meta.dir, '../../../../example');
const TOKEN = 'swipe-test-token';
const SEARCH = '/reusables/search';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 48;
const MAX_QUERY_CHARS = 200;
const LIMIT_ERROR = `limit must be an integer from 1 to ${MAX_LIMIT}`;
const KIND_ERROR = 'kind must be component or block';

const ENTRY: ReusablesSearchEntry = {
  name: 'button',
  title: 'Button',
  kind: 'component',
  description: 'Displays a button.',
  dependencies: ['@rn-primitives/slot'],
  docsUrl: 'https://reactnativereusables.com/docs/components/button',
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

type FakeService = ReusablesService & { searches: ReusablesSearchInput[] };

function fakeService(
  search: (input: ReusablesSearchInput) => Promise<ReusablesSearchEntry[]> = async () => [ENTRY],
): FakeService {
  const searches: ReusablesSearchInput[] = [];
  return {
    searches,
    search: (input) => {
      searches.push(input);
      return search(input);
    },
    reference: () => Promise.reject(new Error('reference is not used by /reusables/search')),
  };
}

describe('POST /reusables/search', () => {
  it('requires the swipe token when auth is enabled', async () => {
    const service = fakeService();
    const base = await start({ token: TOKEN, reusables: service });
    expect((await post(base, SEARCH, {})).status).toBe(401);
    expect((await post(base, SEARCH, {}, { 'x-swipe-token': 'wrong' })).status).toBe(401);
    expect((await post(base, SEARCH, {}, { 'x-swipe-token': TOKEN })).status).toBe(200);
    expect(service.searches).toHaveLength(1);
  });

  it('returns entries, trimming the query, passing the kind and defaulting the limit', async () => {
    const service = fakeService();
    const base = await start({ reusables: service });

    const ok = await post(base, SEARCH, { query: '  button  ' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ entries: [ENTRY] });

    const bodies: unknown[] = [
      {},
      { query: '   ' },
      { kind: 'component' },
      { query: 'login', kind: 'block', limit: MAX_LIMIT },
    ];
    for (const body of bodies) {
      expect((await post(base, SEARCH, body)).status).toBe(200);
    }

    expect(service.searches).toEqual([
      { query: 'button', limit: DEFAULT_LIMIT },
      { limit: DEFAULT_LIMIT },
      { limit: DEFAULT_LIMIT },
      { kind: 'component', limit: DEFAULT_LIMIT },
      { query: 'login', kind: 'block', limit: MAX_LIMIT },
    ]);
  });

  it('rejects invalid bodies with 400 before searching', async () => {
    const service = fakeService();
    const base = await start({ reusables: service });
    const invalid: Array<[unknown, string]> = [
      [null, 'body must be a JSON object'],
      [[], 'body must be a JSON object'],
      ['button', 'body must be a JSON object'],
      [{ query: 42 }, 'query must be a string'],
      [{ query: 'a'.repeat(MAX_QUERY_CHARS + 1) }, `query is too long (max ${MAX_QUERY_CHARS} characters)`],
      [{ kind: 'screen' }, KIND_ERROR],
      [{ kind: 'Component' }, KIND_ERROR],
      [{ kind: null }, KIND_ERROR],
      [{ kind: ['block'] }, KIND_ERROR],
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
    const cases: Array<{ error: ReusablesError; status: number }> = [
      { error: new ReusablesError('network', 'Could not reach React Native Reusables'), status: 502 },
      {
        error: new ReusablesError('invalid', 'React Native Reusables returned a catalog in an unexpected format'),
        status: 502,
      },
      { error: new ReusablesError('timeout', 'React Native Reusables did not answer in time'), status: 504 },
      { error: new ReusablesError('not-found', 'Unknown React Native Reusables component'), status: 404 },
      // A code added later without a route mapping still gets an answer.
      {
        error: new ReusablesError('surprise' as ReusablesErrorCode, 'React Native Reusables did something new'),
        status: 502,
      },
    ];
    for (const { error, status } of cases) {
      const base = await start({ reusables: fakeService(() => Promise.reject(error)) });
      const response = await post(base, SEARCH, { query: 'button' });
      expect({ code: error.code, status: response.status }).toEqual({ code: error.code, status });
      expect(await response.json()).toEqual({ error: error.message });
    }
  });
});
