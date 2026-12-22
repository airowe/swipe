import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMobbinService, parseMobbinSearchResult, readImageDimensions } from './mobbin';
import { MobbinError, type MobbinToolCaller, type MobbinToolResult } from './mobbinMcp';

const PNG_1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==';
const PNG_BYTES = new Uint8Array(Buffer.from(PNG_1x1, 'base64'));
const PREVIEW_JPEG = '/9j/preview';
const MINUTE_MS = 60_000;
const TTL_MS = 10 * MINUTE_MS;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_SCREENS = 6;
const SEARCH_INPUT = { query: 'paywall', platform: 'ios' as const, limit: 4 };
const SEARCH_ARGS = { query: 'paywall', platform: 'ios', mode: 'standard', limit: 4, image_format: 'jpg' };

const REVOLUT = {
  id: 's1',
  app_name: 'Revolut',
  title: 'Paywall',
  mobbin_url: 'https://mobbin.com/screens/s1',
  image_url: 'https://cdn.mobbin.test/s1.jpg',
  width: 390,
  height: 844,
};

// SOI, a 16-byte APP0 segment, then SOF0 declaring height 2, width 3.
const JPEG_3x2 = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  0xff, 0xd9,
]);

function textResult(body: unknown, images: MobbinToolResult['content'] = []): MobbinToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(body) }, ...(images ?? [])] };
}

function pngBlock(data = PNG_1x1) {
  return { type: 'image', data, mimeType: 'image/png' };
}

function imageResponse(
  bytes: Uint8Array,
  headers: Record<string, string> = { 'content-type': 'image/png' },
  status = 200,
): Response {
  return new Response(bytes, { status, headers });
}

type Clock = { now: () => number; set: (value: number) => void };

function clock(start = 0): Clock {
  let value = start;
  return { now: () => value, set: (next) => (value = next) };
}

function recordingCaller(result: MobbinToolResult) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const callTool: MobbinToolCaller = async (name, args) => {
    calls.push({ name, args });
    return result;
  };
  return { callTool, calls };
}

function fetchReturning(response: Response | (() => Response | Promise<Response>)) {
  const urls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return typeof response === 'function' ? response() : response;
  }) as typeof fetch;
  return { fetchFn, urls };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject');
}

describe('parseMobbinSearchResult', () => {
  it('parses structuredContent and camelCase fields, and drops screens missing id/appName/mobbinUrl/imageUrl', () => {
    const result: MobbinToolResult = {
      structuredContent: {
        screens: [
          { id: 'a', appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/a', imageUrl: 'https://cdn.mobbin.test/a.png' },
          { appName: 'NoId', mobbinUrl: 'https://mobbin.com/screens/x', imageUrl: 'https://cdn.mobbin.test/x.png' },
          { id: 'b', mobbinUrl: 'https://mobbin.com/screens/b', imageUrl: 'https://cdn.mobbin.test/b.png' },
          { id: 'c', appName: 'NoUrl', imageUrl: 'https://cdn.mobbin.test/c.png' },
          { id: 'd', appName: 'NoImage', mobbinUrl: 'https://mobbin.com/screens/d' },
          { screen_id: 'e', app_name: 'Spotify', title: 'Home', mobbin_url: 'https://mobbin.com/screens/e', image_url: 'https://cdn.mobbin.test/e.jpg', width: 1170, height: 2532 },
        ],
      },
      content: [pngBlock('a-preview'), pngBlock('x'), pngBlock('b'), pngBlock('c'), pngBlock('d'), pngBlock('e-preview')],
    };

    expect(parseMobbinSearchResult(result)).toEqual([
      {
        id: 'a',
        appName: 'Airbnb',
        mobbinUrl: 'https://mobbin.com/screens/a',
        imageUrl: 'https://cdn.mobbin.test/a.png',
        preview: { base64: 'a-preview', mimeType: 'image/png' },
      },
      {
        id: 'e',
        appName: 'Spotify',
        title: 'Home',
        mobbinUrl: 'https://mobbin.com/screens/e',
        imageUrl: 'https://cdn.mobbin.test/e.jpg',
        width: 1170,
        height: 2532,
        preview: { base64: 'e-preview', mimeType: 'image/png' },
      },
    ]);
  });

  it('accepts a results array in the text block and leaves previews off when there are no image blocks', () => {
    expect(parseMobbinSearchResult(textResult({ results: [REVOLUT] }))).toEqual([
      {
        id: 's1',
        appName: 'Revolut',
        title: 'Paywall',
        mobbinUrl: 'https://mobbin.com/screens/s1',
        imageUrl: 'https://cdn.mobbin.test/s1.jpg',
        width: 390,
        height: 844,
      },
    ]);
  });

  it(`caps the parsed screens at ${MAX_SCREENS}`, () => {
    const screens = Array.from({ length: MAX_SCREENS + 3 }, (_, index) => ({ ...REVOLUT, id: `s${index}` }));
    expect(parseMobbinSearchResult(textResult({ screens })).map((screen) => screen.id)).toEqual(
      screens.slice(0, MAX_SCREENS).map((screen) => screen.id),
    );
  });

  // /redesign refuses these, so the app must never be offered them.
  it.each([
    ['another host', { mobbin_url: 'https://evil.test/screens/s1' }],
    ['a lookalike host', { mobbin_url: 'https://mobbin.com.evil.test/screens/s1' }],
    ['http', { mobbin_url: 'http://mobbin.com/screens/s1' }],
    ['whitespace in the link', { mobbin_url: 'https://mobbin.com/screens/s1 extra' }],
    ['a control character in the link', { mobbin_url: 'https://mobbin.com/screens/s1\u0007' }],
    ['a link over 500 characters', { mobbin_url: `https://mobbin.com/${'x'.repeat(482)}` }],
    ['an app name over 120 characters', { app_name: 'x'.repeat(121) }],
    ['an app name of only control characters', { app_name: '\u0000\n' }],
  ])('drops a screen with %s', (_label, override) => {
    const screens = [{ ...REVOLUT, id: 'bad', ...override }, REVOLUT];
    expect(parseMobbinSearchResult(textResult({ screens })).map((screen) => screen.id)).toEqual([REVOLUT.id]);
  });

  it('cleans control characters and padding out of the app name it returns', () => {
    const [screen] = parseMobbinSearchResult(textResult({ screens: [{ ...REVOLUT, app_name: ' Revolut\tBank ' }] }));
    expect(screen?.appName).toBe('Revolut Bank');
  });

  it('returns no screens, without an error, when Mobbin found none', () => {
    expect(parseMobbinSearchResult(textResult({ screens: [] }))).toEqual([]);
  });

  it('throws MobbinError failed when Mobbin returns screens but none can be read', () => {
    const screens = [
      { screenId: 's1', name: 'Revolut', url: 'https://mobbin.com/screens/s1' },
      { ...REVOLUT, mobbin_url: 'https://evil.test/x' },
    ];
    let thrown: unknown;
    try {
      parseMobbinSearchResult(textResult({ screens }));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MobbinError);
    expect((thrown as MobbinError).code).toBe('failed');
    expect((thrown as MobbinError).message).toBe('Mobbin returned screens in an unexpected format');
  });

  it('ignores non-numeric or non-positive dimensions', () => {
    const [screen] = parseMobbinSearchResult(textResult({ screens: [{ ...REVOLUT, width: '390', height: 0 }] }));
    expect(screen).not.toHaveProperty('width');
    expect(screen).not.toHaveProperty('height');
  });

  it.each([
    ['a text block that is not JSON', { content: [{ type: 'text', text: 'No screens found' }] }],
    ['no structuredContent or text block', { content: [pngBlock()] }],
    ['JSON without a screens or results array', textResult({ items: [REVOLUT] })],
  ] as const)('rejects %s with MobbinError failed', (_label, result) => {
    let thrown: unknown;
    try {
      parseMobbinSearchResult(result as MobbinToolResult);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MobbinError);
    expect((thrown as MobbinError).code).toBe('failed');
  });
});

describe('readImageDimensions', () => {
  it.each([
    ['a PNG', PNG_BYTES, 'image/png', { width: 1, height: 1 }],
    ['a JPEG', JPEG_3x2, 'image/jpeg', { width: 3, height: 2 }],
  ] as const)('reads %s header', (_label, bytes, mimeType, expected) => {
    expect(readImageDimensions(bytes, mimeType)).toEqual(expected);
  });

  it.each([
    ['PNG bytes declared as JPEG', PNG_BYTES, 'image/jpeg'],
    ['JPEG bytes declared as PNG', JPEG_3x2, 'image/png'],
    ['a truncated PNG', PNG_BYTES.slice(0, 20), 'image/png'],
    ['a JPEG without a frame header', JPEG_3x2.slice(0, 20), 'image/jpeg'],
    ['an unsupported type', PNG_BYTES, 'image/gif'],
  ] as const)('returns null for %s', (_label, bytes, mimeType) => {
    expect(readImageDimensions(bytes, mimeType)).toBeNull();
  });
});

describe('createMobbinService', () => {
  it('calls search_screens in standard mode and parses screens with previews paired by order', async () => {
    const { callTool, calls } = recordingCaller(textResult({ screens: [REVOLUT] }, [pngBlock()]));
    const service = createMobbinService({ callTool, fetchFn: fetchReturning(imageResponse(PNG_BYTES)).fetchFn });

    const screens = await service.search(SEARCH_INPUT);

    expect(calls).toEqual([{ name: 'search_screens', args: SEARCH_ARGS }]);
    expect(screens).toEqual([
      {
        id: 's1',
        appName: 'Revolut',
        title: 'Paywall',
        mobbinUrl: 'https://mobbin.com/screens/s1',
        preview: { base64: PNG_1x1, mimeType: 'image/png' },
      },
    ]);
    expect(screens[0]).not.toHaveProperty('imageUrl');
  });

  it('downloads the chosen screen image, validates type and size, and reads dimensions', async () => {
    const { callTool } = recordingCaller(textResult({ screens: [REVOLUT] }, [pngBlock()]));
    const { fetchFn, urls } = fetchReturning(imageResponse(PNG_BYTES));
    const service = createMobbinService({ callTool, fetchFn });

    await service.search(SEARCH_INPUT);
    const result = await service.image('s1');

    expect(urls).toEqual([REVOLUT.image_url]);
    expect(result?.image).toEqual({ base64: PNG_1x1, mimeType: 'image/png', width: 1, height: 1 });
    expect(result?.screen.appName).toBe('Revolut');
    expect(result?.screen.mobbinUrl).toBe(REVOLUT.mobbin_url);
  });

  it('accepts a JPEG with a charset parameter on its content type', async () => {
    const { callTool } = recordingCaller(textResult({ screens: [REVOLUT] }));
    const { fetchFn } = fetchReturning(imageResponse(JPEG_3x2, { 'content-type': 'Image/JPEG; charset=binary' }));
    const service = createMobbinService({ callTool, fetchFn });

    await service.search(SEARCH_INPUT);

    expect((await service.image('s1'))?.image).toMatchObject({ mimeType: 'image/jpeg', width: 3, height: 2 });
  });

  const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
  oversized.set(PNG_BYTES);

  it.each([
    ['a non-https image URL', 'http://cdn.mobbin.test/s1.jpg', () => imageResponse(PNG_BYTES)],
    ['an unparsable image URL', 'not a url', () => imageResponse(PNG_BYTES)],
    ['a non-image content type', REVOLUT.image_url, () => imageResponse(PNG_BYTES, { 'content-type': 'text/html' })],
    ['a missing content type', REVOLUT.image_url, () => imageResponse(PNG_BYTES, {})],
    ['an unsupported image type', REVOLUT.image_url, () => imageResponse(PNG_BYTES, { 'content-type': 'image/gif' })],
    [
      'a content-length above 4MB',
      REVOLUT.image_url,
      () => imageResponse(PNG_BYTES, { 'content-type': 'image/png', 'content-length': String(MAX_IMAGE_BYTES + 1) }),
    ],
    ['a body above 4MB without content-length', REVOLUT.image_url, () => imageResponse(oversized)],
    ['HTTP 403', REVOLUT.image_url, () => imageResponse(PNG_BYTES, { 'content-type': 'image/png' }, 403)],
    ['bytes that do not match the declared type', REVOLUT.image_url, () => imageResponse(JPEG_3x2)],
    [
      'a network failure',
      REVOLUT.image_url,
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ] as const)('rejects %s with MobbinError failed', async (_label, imageUrl, respond) => {
    const { callTool } = recordingCaller(textResult({ screens: [{ ...REVOLUT, image_url: imageUrl }] }));
    const { fetchFn } = fetchReturning(respond);
    const service = createMobbinService({ callTool, fetchFn });
    await service.search(SEARCH_INPUT);

    const error = await rejection(service.image('s1'));

    expect(error).toBeInstanceOf(MobbinError);
    expect((error as MobbinError).code).toBe('failed');
    expect((error as MobbinError).message).not.toContain(imageUrl);
  });

  describe('download timeout', () => {
    const TIMEOUT_MS = 20;

    async function timedOutError(fetchFn: typeof fetch): Promise<unknown> {
      const { callTool } = recordingCaller(textResult({ screens: [REVOLUT] }));
      const service = createMobbinService({ callTool, fetchFn, imageTimeoutMs: TIMEOUT_MS });
      await service.search(SEARCH_INPUT);
      return rejection(service.image('s1'));
    }

    function expectTimedOut(error: unknown): void {
      expect(error).toBeInstanceOf(MobbinError);
      expect((error as MobbinError).code).toBe('failed');
      expect((error as MobbinError).message).toContain('timed out');
    }

    it('aborts a request that never responds', async () => {
      let signal: AbortSignal | undefined;
      const fetchFn = ((_input: RequestInfo | URL, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }) as typeof fetch;

      expectTimedOut(await timedOutError(fetchFn));
      expect(signal?.aborted).toBe(true);
    });

    it('gives up on a body that stops sending bytes', async () => {
      let cancelled = false;
      const stalled = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(PNG_BYTES.slice(0, 8));
        },
        cancel() {
          cancelled = true;
        },
      });
      const { fetchFn } = fetchReturning(() => new Response(stalled, { headers: { 'content-type': 'image/png' } }));

      expectTimedOut(await timedOutError(fetchFn));
      expect(cancelled).toBe(true);
    });
  });

  it('returns null for an unknown or expired screenId', async () => {
    const time = clock(0);
    const { callTool } = recordingCaller(textResult({ screens: [REVOLUT] }));
    const { fetchFn, urls } = fetchReturning(() => imageResponse(PNG_BYTES));
    const service = createMobbinService({ callTool, fetchFn, now: time.now });

    await service.search(SEARCH_INPUT);
    expect(await service.image('unknown')).toBeNull();

    time.set(TTL_MS - 1);
    expect(await service.image('s1')).not.toBeNull();

    time.set(11 * MINUTE_MS);
    expect(await service.image('s1')).toBeNull();
    expect(urls).toHaveLength(1);
  });

  it('evicts the oldest registered screens beyond 200 entries', async () => {
    const REGISTRY_CAP = 200;
    let batch = 0;
    const callTool: MobbinToolCaller = async () => {
      const start = batch * MAX_SCREENS;
      batch += 1;
      return textResult({
        screens: Array.from({ length: MAX_SCREENS }, (_, index) => ({ ...REVOLUT, id: `s${start + index}` })),
      });
    };
    const { fetchFn } = fetchReturning(() => imageResponse(PNG_BYTES));
    const service = createMobbinService({ callTool, fetchFn });
    const searches = Math.ceil((REGISTRY_CAP + 1) / MAX_SCREENS);

    for (let index = 0; index < searches; index += 1) await service.search(SEARCH_INPUT);
    const newest = searches * MAX_SCREENS - 1;
    const oldestKept = newest - REGISTRY_CAP + 1;

    expect(await service.image('s0')).toBeNull();
    expect(await service.image(`s${oldestKept - 1}`)).toBeNull();
    expect(await service.image(`s${oldestKept}`)).not.toBeNull();
    expect(await service.image(`s${newest}`)).not.toBeNull();
  });

  describe('without an injected callTool', () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'swipe-mobbin-'));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('connects lazily on first search and reports a missing login as not-connected', async () => {
      const fetchFn = (async () => {
        throw new Error('no request expected without a login');
      }) as unknown as typeof fetch;
      const service = createMobbinService({ tokenPath: join(dir, 'mobbin.json'), fetchFn });

      const error = await rejection(service.search(SEARCH_INPUT));

      expect(error).toBeInstanceOf(MobbinError);
      expect((error as MobbinError).code).toBe('not-connected');
    });
  });
});
