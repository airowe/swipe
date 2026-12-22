import { afterEach, describe, expect, it } from 'bun:test';
import { fetchMobbinImage, searchMobbin } from './mobbinClient';
import { clearPairing, getPairing, setPairing } from './pairing';

const SERVER_URL = 'http://mac:4318';
const TOKEN = 'secret';
const UNAUTHORIZED = 401;

type Call = { url: string; init: RequestInit };

function recordingFetch(body: unknown, status = 200): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

afterEach(() => {
  clearPairing();
});

describe('searchMobbin', () => {
  it('posts the search query with auth header and turns previews into data URIs', async () => {
    const { fetchFn, calls } = recordingFetch({
      screens: [
        {
          id: 'screen-1',
          appName: 'Airbnb',
          title: 'Checkout',
          mobbinUrl: 'https://mobbin.com/screens/screen-1',
          preview: { base64: 'aGVsbG8=', mimeType: 'image/webp' },
        },
        { id: 'screen-2', appName: 'Linear', mobbinUrl: 'https://mobbin.com/screens/screen-2' },
      ],
    });
    const screens = await searchMobbin(
      SERVER_URL,
      { query: 'checkout', platform: 'ios', limit: 12 },
      TOKEN,
      fetchFn,
    );
    expect(screens).toEqual([
      {
        id: 'screen-1',
        appName: 'Airbnb',
        title: 'Checkout',
        mobbinUrl: 'https://mobbin.com/screens/screen-1',
        previewUri: 'data:image/webp;base64,aGVsbG8=',
      },
      { id: 'screen-2', appName: 'Linear', mobbinUrl: 'https://mobbin.com/screens/screen-2' },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SERVER_URL}/mobbin/search`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-swipe-token': TOKEN,
    });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      query: 'checkout',
      platform: 'ios',
      limit: 12,
    });
  });

  it('omits the token header when no token is given', async () => {
    const { fetchFn, calls } = recordingFetch({ screens: [] });
    expect(await searchMobbin(SERVER_URL, { query: 'login', platform: 'web' }, undefined, fetchFn)).toEqual([]);
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('surfaces the server error message and calls pairing rejection handling on 401', async () => {
    setPairing({ serverUrl: SERVER_URL, token: TOKEN });
    const { fetchFn } = recordingFetch({ error: 'Pairing token rejected.' }, UNAUTHORIZED);
    const error = await searchMobbin(SERVER_URL, { query: 'checkout', platform: 'ios' }, TOKEN, fetchFn).catch(
      (caught: unknown) => caught,
    );
    expect((error as Error).message).toBe('Swipe: Mobbin search failed: Pairing token rejected.');
    expect(getPairing()).toBeNull();
  });

  it('drops malformed screens and an unusable preview', async () => {
    const { fetchFn } = recordingFetch({
      screens: [
        { id: 'screen-1', appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1', preview: { base64: 1 } },
        { id: 'screen-2', mobbinUrl: 'https://mobbin.com/screens/screen-2' },
        null,
      ],
    });
    expect(await searchMobbin(SERVER_URL, { query: 'x', platform: 'ios' }, undefined, fetchFn)).toEqual([
      { id: 'screen-1', appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' },
    ]);
  });

  it('throws when the search response has no screens list', async () => {
    const { fetchFn } = recordingFetch({});
    await expect(
      searchMobbin(SERVER_URL, { query: 'x', platform: 'ios' }, undefined, fetchFn),
    ).rejects.toThrow('Swipe: Mobbin search failed: ');
  });

  it('falls back to the status code when the error body is not JSON', async () => {
    const fetchFn = (async () => new Response('nope', { status: 502 })) as unknown as typeof fetch;
    await expect(
      searchMobbin(SERVER_URL, { query: 'checkout', platform: 'ios' }, undefined, fetchFn),
    ).rejects.toThrow('Swipe: Mobbin search failed: HTTP 502');
  });
});

describe('fetchMobbinImage', () => {
  const imageBody = {
    image: { base64: 'aGVsbG8=', mimeType: 'image/png', width: 1170, height: 2532 },
    inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' },
    title: 'Checkout',
  };

  it('fetches an image and attaches inspiration metadata to the ReferenceImage', async () => {
    const { fetchFn, calls } = recordingFetch(imageBody);
    const image = await fetchMobbinImage(SERVER_URL, 'screen-1', TOKEN, fetchFn);
    expect(image).toEqual({
      base64: 'aGVsbG8=',
      mimeType: 'image/png',
      width: 1170,
      height: 2532,
      inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' },
    });
    expect(calls[0].url).toBe(`${SERVER_URL}/mobbin/image`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-swipe-token': TOKEN,
    });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ screenId: 'screen-1' });
  });

  it('surfaces the server error message and calls pairing rejection handling on 401', async () => {
    setPairing({ serverUrl: SERVER_URL, token: TOKEN });
    const { fetchFn } = recordingFetch({ error: 'Pairing token rejected.' }, UNAUTHORIZED);
    await expect(fetchMobbinImage(SERVER_URL, 'screen-1', TOKEN, fetchFn)).rejects.toThrow(
      'Swipe: Mobbin image failed: Pairing token rejected.',
    );
    expect(getPairing()).toBeNull();
  });

  it.each([
    ['no image', { inspiration: imageBody.inspiration }],
    ['a non-numeric width', { ...imageBody, image: { ...imageBody.image, width: '1170' } }],
    ['a missing base64', { ...imageBody, image: { ...imageBody.image, base64: undefined } }],
    ['no inspiration', { image: imageBody.image }],
    ['a non-string app name', { ...imageBody, inspiration: { ...imageBody.inspiration, appName: 7 } }],
    ['a missing Mobbin URL', { ...imageBody, inspiration: { appName: 'Airbnb' } }],
  ])('throws when the image response is missing fields (%s)', async (_label, body) => {
    const { fetchFn } = recordingFetch(body);
    await expect(fetchMobbinImage(SERVER_URL, 'screen-1', undefined, fetchFn)).rejects.toThrow(
      /^Swipe: Mobbin image failed: /,
    );
  });
});
