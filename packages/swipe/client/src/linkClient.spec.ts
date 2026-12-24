import { describe, expect, it } from 'bun:test';
import { fetchLinkScreenshot, linkHost, parseLinkMessage } from './linkClient';
import { clearPairing, getPairing, setPairing } from './pairing';

describe('parseLinkMessage', () => {
  it('finds a bare link with no extra text', () => {
    expect(parseLinkMessage('https://example.com/landing')).toEqual({
      url: 'https://example.com/landing',
      rest: '',
    });
  });

  it('splits a link out of surrounding words', () => {
    expect(parseLinkMessage('make it look like https://example.com please')).toEqual({
      url: 'https://example.com',
      rest: 'make it look like  please',
    });
  });

  it('strips trailing punctuation from the link', () => {
    expect(parseLinkMessage('copy http://example.com/style.')).toEqual({
      url: 'http://example.com/style',
      rest: 'copy',
    });
  });

  it.each([
    ['https://en.wikipedia.org/wiki/Card_(sport)', 'https://en.wikipedia.org/wiki/Card_(sport)', ''],
    ['https://en.wikipedia.org/wiki/Card_(sport).', 'https://en.wikipedia.org/wiki/Card_(sport)', ''],
    ['like this (https://example.com/a)', 'https://example.com/a', 'like this ('],
    ['http://[::1]:3000', 'http://[::1]:3000', ''],
    ['http://[::1]', 'http://[::1]', ''],
  ])('keeps a closing bracket only when the link opened it: %s', (text, url, rest) => {
    expect(parseLinkMessage(text)).toEqual({ url, rest });
  });

  it('still recognises other schemes so the server can refuse them', () => {
    expect(parseLinkMessage('ftp://example.com')).toEqual({
      url: 'ftp://example.com',
      rest: '',
    });
  });

  it('returns null when there is no link', () => {
    expect(parseLinkMessage('make it darker')).toBeNull();
    expect(parseLinkMessage('example.com')).toBeNull();
  });
});

describe('linkHost', () => {
  it('returns the host without www', () => {
    expect(linkHost('https://www.example.com/page')).toBe('example.com');
    expect(linkHost('https://sub.example.com/')).toBe('sub.example.com');
  });

  it('falls back to the raw text for an unparseable link', () => {
    expect(linkHost('not a url')).toBe('not a url');
  });
});

describe('fetchLinkScreenshot', () => {
  it('posts the url with the token and returns the reference image', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({
          image: { base64: 'aGVsbG8=', mimeType: 'image/png', width: 1280, height: 900 },
          url: 'https://example.com/',
          durationMs: 1850,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const image = await fetchLinkScreenshot('http://mac:4318', 'https://example.com', 'secret', fetchFn);
    expect(image).toEqual({ base64: 'aGVsbG8=', mimeType: 'image/png', width: 1280, height: 900 });
    expect(calls[0].url).toBe('http://mac:4318/screenshot');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-swipe-token': 'secret',
    });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ url: 'https://example.com' });
  });

  it('carries design notes returned for a Figma frame link', async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          image: { base64: 'aGVsbG8=', mimeType: 'image/png', width: 720, height: 440 },
          url: 'https://www.figma.com/design/KEY/File?node-id=12-345',
          durationMs: 420,
          notes: 'FRAME "Card": fill #FFFFFF',
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const image = await fetchLinkScreenshot(
      'http://127.0.0.1:4318',
      'https://www.figma.com/design/KEY/File?node-id=12-345',
      undefined,
      fetchFn,
    );
    expect(image).toEqual({
      base64: 'aGVsbG8=',
      mimeType: 'image/png',
      width: 720,
      height: 440,
      notes: 'FRAME "Card": fill #FFFFFF',
    });
  });

  it('ignores a non-string notes field', async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          image: { base64: 'aGVsbG8=', mimeType: 'image/png', width: 720, height: 440 },
          notes: 123,
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const image = await fetchLinkScreenshot(
      'http://127.0.0.1:4318',
      'https://example.com',
      undefined,
      fetchFn,
    );
    expect(image.notes).toBeUndefined();
  });

  it('surfaces the server error, such as a private address', async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: 'Local and private addresses are not allowed.' }), {
        status: 400,
      })) as unknown as typeof fetch;
    const error = await fetchLinkScreenshot(
      'http://127.0.0.1:4318',
      'http://192.168.1.1',
      undefined,
      fetchFn,
    ).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe(
      'Swipe: link failed: Local and private addresses are not allowed.',
    );
  });

  it('rejects a response without an image', async () => {
    const fetchFn = (async () => new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    await expect(
      fetchLinkScreenshot('http://127.0.0.1:4318', 'https://example.com', undefined, fetchFn),
    ).rejects.toThrow('image');
  });
});

describe('fetchLinkScreenshot while paired', () => {
  const serverUrl = 'https://swipe.example.com';
  const pairing = { serverUrl, token: 'test-token' };

  it.each([
    { error: 'Figma rejected the access token.', left: pairing },
    { error: 'unauthorized', left: null },
  ])('answers 401 "$error"', async ({ error, left }) => {
    setPairing(pairing);
    const fetchFn = (async () => Response.json({ error }, { status: 401 })) as unknown as typeof fetch;
    const failure = fetchLinkScreenshot(serverUrl, 'https://figma.com/design/a', pairing.token, fetchFn);
    await expect(failure).rejects.toThrow(error);
    expect(getPairing()).toEqual(left);
    clearPairing();
  });
});
