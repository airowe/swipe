import { afterEach, describe, expect, it } from 'bun:test';
import { searchLuce } from './luceClient';
import { clearPairing, getPairing, setPairing } from './pairing';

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

const baseEntry = {
  slug: 'shimmer-text',
  name: 'ShimmerText',
  packageName: '@luce/shimmer-text',
  description: 'Text with a moving highlight.',
  docsUrl: 'https://luce.example/docs/shimmer-text',
};

afterEach(() => {
  clearPairing();
});

describe('searchLuce', () => {
  it('posts the query and limit with the auth header and maps entries', async () => {
    const { fetchFn, calls } = recordingFetch({ entries: [baseEntry, { ...baseEntry, slug: 'b', docsUrl: '' }] });
    const entries = await searchLuce(SERVER_URL, { query: 'shimmer', limit: 12 }, fetchFn, TOKEN);
    expect(entries).toEqual([baseEntry, { ...baseEntry, slug: 'b', docsUrl: '' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SERVER_URL}/luce/search`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-swipe-token': TOKEN,
    });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ query: 'shimmer', limit: 12 });
  });

  it('sends an empty object and omits the token header for empty input', async () => {
    const { fetchFn, calls } = recordingFetch({ entries: [] });
    expect(await searchLuce(SERVER_URL, {}, fetchFn)).toEqual([]);
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({});
  });

  it.each([undefined, null, 7, {}, true])('treats a non-string docsUrl %p as empty', async (docsUrl) => {
    const { fetchFn } = recordingFetch({ entries: [{ ...baseEntry, docsUrl }] });
    expect(await searchLuce(SERVER_URL, {}, fetchFn)).toEqual([{ ...baseEntry, docsUrl: '' }]);
  });

  it('drops malformed entries', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, slug: 1 },
        { ...baseEntry, name: undefined },
        { ...baseEntry, packageName: null },
        { ...baseEntry, description: undefined },
        null,
        'x',
        baseEntry,
      ],
    });
    expect(await searchLuce(SERVER_URL, {}, fetchFn)).toEqual([baseEntry]);
  });

  it('surfaces the server error and clears pairing on 401', async () => {
    setPairing({ serverUrl: SERVER_URL, token: TOKEN });
    const { fetchFn } = recordingFetch({ error: 'Pairing token rejected.' }, UNAUTHORIZED);
    const error = await searchLuce(SERVER_URL, {}, fetchFn, TOKEN).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('Swipe: Luce search failed: Pairing token rejected.');
    expect(getPairing()).toBeNull();
  });

  it('falls back to the status code when the error body is not JSON', async () => {
    const fetchFn = (async () => new Response('nope', { status: BAD_GATEWAY })) as unknown as typeof fetch;
    await expect(searchLuce(SERVER_URL, {}, fetchFn)).rejects.toThrow('Swipe: Luce search failed: HTTP 502');
  });

  it.each([{}, { entries: 'nope' }, { entries: null }, null])(
    'throws when the response %p has no entries array',
    async (body) => {
      const { fetchFn } = recordingFetch(body);
      await expect(searchLuce(SERVER_URL, {}, fetchFn)).rejects.toThrow(
        'Swipe: Luce search failed: server did not return entries',
      );
    },
  );
});
