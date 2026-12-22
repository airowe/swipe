import { afterEach, describe, expect, it } from 'bun:test';
import { clearPairing, getPairing, setPairing } from './pairing';
import { searchReusables, type ReusablesSearchEntry } from './reusablesClient';

const SERVER_URL = 'http://mac:4318';
const TOKEN = 'secret';
const UNAUTHORIZED = 401;
const BAD_GATEWAY = 502;

type Call = { url: string; init: RequestInit };

function recordingFetch(body: unknown, status = 200): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const baseEntry: ReusablesSearchEntry = {
  name: 'button',
  title: 'Button',
  kind: 'component',
  description: 'A pressable button',
  dependencies: ['@rn-primitives/slot'],
  docsUrl: 'https://reactnativereusables.com/docs/components/button',
};

afterEach(() => {
  clearPairing();
});

describe('searchReusables', () => {
  it('posts the input with the auth header and returns entries', async () => {
    const { fetchFn, calls } = recordingFetch({
      entries: [baseEntry, { ...baseEntry, name: 'login-form', title: 'Login Form', kind: 'block' }],
    });
    const entries = await searchReusables(
      SERVER_URL,
      { query: 'button', kind: 'component', limit: 12 },
      fetchFn,
      TOKEN,
    );
    expect(entries).toEqual([
      baseEntry,
      { ...baseEntry, name: 'login-form', title: 'Login Form', kind: 'block' },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SERVER_URL}/reusables/search`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-swipe-token': TOKEN,
    });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      query: 'button',
      kind: 'component',
      limit: 12,
    });
  });

  it('sends an empty object and omits the token header for empty input', async () => {
    const { fetchFn, calls } = recordingFetch({ entries: [] });
    expect(await searchReusables(SERVER_URL, {}, fetchFn)).toEqual([]);
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({});
  });

  it('keeps only component and block kinds', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, name: 'a', kind: 'block' },
        { ...baseEntry, name: 'b', kind: 'hook' },
        { ...baseEntry, name: 'c', kind: 7 },
        { ...baseEntry, name: 'd', kind: undefined },
      ],
    });
    const entries = await searchReusables(SERVER_URL, {}, fetchFn);
    expect(entries.map((entry) => entry.name)).toEqual(['a']);
  });

  it('keeps only string dependencies and treats non-array dependencies as empty', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, name: 'a', dependencies: ['x', 1, null, 'y'] },
        { ...baseEntry, name: 'b', dependencies: 'nope' },
        { ...baseEntry, name: 'c', dependencies: undefined },
      ],
    });
    const entries = await searchReusables(SERVER_URL, {}, fetchFn);
    expect(entries.map((entry) => entry.dependencies)).toEqual([['x', 'y'], [], []]);
  });

  it('falls back to an empty docsUrl when it is not a string', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, name: 'a', docsUrl: 3 },
        { ...baseEntry, name: 'b', docsUrl: undefined },
      ],
    });
    const entries = await searchReusables(SERVER_URL, {}, fetchFn);
    expect(entries.map((entry) => entry.docsUrl)).toEqual(['', '']);
  });

  it('drops malformed entries', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, name: 1 },
        { ...baseEntry, title: undefined },
        { ...baseEntry, description: undefined },
        { ...baseEntry, name: undefined },
        null,
        'x',
        baseEntry,
      ],
    });
    expect(await searchReusables(SERVER_URL, {}, fetchFn)).toEqual([baseEntry]);
  });

  it('surfaces the server error and clears pairing on 401', async () => {
    setPairing({ serverUrl: SERVER_URL, token: TOKEN });
    const { fetchFn } = recordingFetch({ error: 'Pairing token rejected.' }, UNAUTHORIZED);
    const error = await searchReusables(SERVER_URL, {}, fetchFn, TOKEN).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('Swipe: Reusables search failed: Pairing token rejected.');
    expect(getPairing()).toBeNull();
  });

  it('falls back to the status code when the error body is not JSON', async () => {
    const fetchFn = (async () => new Response('nope', { status: BAD_GATEWAY })) as unknown as typeof fetch;
    await expect(searchReusables(SERVER_URL, {}, fetchFn)).rejects.toThrow(
      'Swipe: Reusables search failed: HTTP 502',
    );
  });

  it('throws when the response has no entries array', async () => {
    const { fetchFn } = recordingFetch({});
    await expect(searchReusables(SERVER_URL, {}, fetchFn)).rejects.toThrow(
      'Swipe: Reusables search failed: server did not return entries',
    );
  });
});
