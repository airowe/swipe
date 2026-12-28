import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createSwipeServer, type SwipeServerOptions } from './server';
import type { MobbinScreen, MobbinSearchInput, MobbinService } from './mobbin';
import { MobbinError, type MobbinErrorCode } from './mobbinMcp';

const ROOT = resolve(import.meta.dir, '../../../../example');
const TOKEN = 'swipe-test-token';
const SEARCH = '/mobbin/search';
const IMAGE = '/mobbin/image';
const NOT_ENABLED = 'Mobbin is not enabled. Start the server with --mobbin.';
const NOT_CONNECTED = "Mobbin is not connected. Run 'npx expo-swipe mobbin login' on the computer running Swipe.";
const RATE_LIMITED = 'Mobbin rate limit reached. Try again later.';
const UNKNOWN_SCREEN = 'unknown Mobbin screen';
const DEFAULT_LIMIT = 4;
const MAX_LIMIT = 6;
const MAX_QUERY_CHARS = 200;
const MAX_SCREEN_ID_CHARS = 200;

const SUMMARY = {
  id: 'screen-1',
  appName: 'Airbnb',
  title: 'Search results',
  mobbinUrl: 'https://mobbin.com/screens/screen-1',
  preview: { base64: 'cHJldmlldw==', mimeType: 'image/jpeg' },
};

const SCREEN: MobbinScreen = {
  id: 'screen-1',
  appName: 'Airbnb',
  title: 'Search results',
  mobbinUrl: 'https://mobbin.com/screens/screen-1',
  imageUrl: 'https://cdn.mobbin.com/signed/screen-1.jpg?token=secret',
};

const IMAGE_RESULT = { base64: 'aW1hZ2U=', mimeType: 'image/jpeg', width: 1170, height: 2532 };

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

type FakeService = MobbinService & { searches: MobbinSearchInput[]; images: string[] };

function fakeService(overrides: Partial<MobbinService> = {}): FakeService {
  const searches: MobbinSearchInput[] = [];
  const images: string[] = [];
  return {
    searches,
    images,
    search: async (input) => {
      searches.push(input);
      return overrides.search ? overrides.search(input) : [SUMMARY];
    },
    image: async (screenId) => {
      images.push(screenId);
      if (overrides.image) return overrides.image(screenId);
      return screenId === SCREEN.id ? { image: IMAGE_RESULT, screen: SCREEN } : null;
    },
  };
}

function failingService(error: Error): MobbinService {
  return {
    search: () => Promise.reject(error),
    image: () => Promise.reject(error),
  };
}

describe('Mobbin routes', () => {
  it('returns 503 from the Mobbin routes when the service is not enabled', async () => {
    const base = await start();
    for (const [path, body] of [
      [SEARCH, { query: 'onboarding', platform: 'ios' }],
      [IMAGE, { screenId: SCREEN.id }],
    ] as const) {
      const response = await post(base, path, body);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: NOT_ENABLED });
    }
  });

  it('requires the swipe token for the Mobbin routes when auth is enabled', async () => {
    const service = fakeService();
    const base = await start({ token: TOKEN, mobbin: service });
    for (const [path, body] of [
      [SEARCH, { query: 'onboarding', platform: 'ios' }],
      [IMAGE, { screenId: SCREEN.id }],
    ] as const) {
      expect((await post(base, path, body)).status).toBe(401);
      expect((await post(base, path, body, { 'x-swipe-token': 'wrong' })).status).toBe(401);
      expect((await post(base, path, body, { 'x-swipe-token': TOKEN })).status).toBe(200);
    }
    expect(service.searches).toHaveLength(1);
    expect(service.images).toEqual([SCREEN.id]);
  });

  it('searches and returns screens, validating query, platform and limit', async () => {
    const service = fakeService();
    const base = await start({ mobbin: service });

    const ok = await post(base, SEARCH, { query: '  onboarding  ', platform: 'web' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ screens: [SUMMARY] });
    expect(service.searches).toEqual([{ query: 'onboarding', platform: 'web', limit: DEFAULT_LIMIT }]);

    const withLimit = await post(base, SEARCH, { query: 'checkout', platform: 'ios', limit: MAX_LIMIT });
    expect(withLimit.status).toBe(200);
    expect(service.searches[1]).toEqual({ query: 'checkout', platform: 'ios', limit: MAX_LIMIT });

    const invalid: Array<[unknown, string]> = [
      [[], 'body must be a JSON object'],
      [{ platform: 'ios' }, 'query must be a non-empty string'],
      [{ query: 42, platform: 'ios' }, 'query must be a non-empty string'],
      [{ query: '   ', platform: 'ios' }, 'query must be a non-empty string'],
      [
        { query: 'a'.repeat(MAX_QUERY_CHARS + 1), platform: 'ios' },
        `query is too long (max ${MAX_QUERY_CHARS} characters)`,
      ],
      [{ query: 'onboarding' }, 'platform must be ios or web'],
      [{ query: 'onboarding', platform: 'android' }, 'platform must be ios or web'],
      [{ query: 'onboarding', platform: 'ios', limit: 0 }, `limit must be an integer from 1 to ${MAX_LIMIT}`],
      [
        { query: 'onboarding', platform: 'ios', limit: MAX_LIMIT + 1 },
        `limit must be an integer from 1 to ${MAX_LIMIT}`,
      ],
      [{ query: 'onboarding', platform: 'ios', limit: 2.5 }, `limit must be an integer from 1 to ${MAX_LIMIT}`],
      [{ query: 'onboarding', platform: 'ios', limit: '3' }, `limit must be an integer from 1 to ${MAX_LIMIT}`],
    ];
    for (const [body, error] of invalid) {
      const response = await post(base, SEARCH, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error });
    }
    expect(service.searches).toHaveLength(2);
  });

  it('returns the chosen image with inspiration metadata', async () => {
    const service = fakeService();
    const base = await start({ mobbin: service });
    const response = await post(base, IMAGE, { screenId: SCREEN.id });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      image: IMAGE_RESULT,
      inspiration: { appName: SCREEN.appName, mobbinUrl: SCREEN.mobbinUrl },
      title: SCREEN.title,
    });
    expect(JSON.stringify(body)).not.toContain(SCREEN.imageUrl);

    const untitled = fakeService({
      image: async () => ({ image: IMAGE_RESULT, screen: { ...SCREEN, title: undefined } }),
    });
    const untitledBase = await start({ mobbin: untitled });
    const untitledBody = await (await post(untitledBase, IMAGE, { screenId: SCREEN.id })).json();
    expect(untitledBody).toEqual({
      image: IMAGE_RESULT,
      inspiration: { appName: SCREEN.appName, mobbinUrl: SCREEN.mobbinUrl },
    });

    const invalid: unknown[] = [null, {}, { screenId: 7 }, { screenId: '' }, { screenId: 'x'.repeat(MAX_SCREEN_ID_CHARS + 1) }];
    for (const bad of invalid) {
      const rejected = await post(base, IMAGE, bad);
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toEqual({
        error: bad === null ? 'body must be a JSON object' : `screenId must be a string of 1 to ${MAX_SCREEN_ID_CHARS} characters`,
      });
    }
    expect(service.images).toEqual([SCREEN.id]);
  });

  it('maps not-connected, rate-limited and failed errors to 503, 429 + Retry-After, 502', async () => {
    const retryAfterSeconds = 42;
    const cases: Array<{ error: MobbinError; status: number; message: string; retryAfter?: string }> = [
      { error: new MobbinError('not-connected', 'no token file'), status: 503, message: NOT_CONNECTED },
      {
        error: new MobbinError('rate-limited', 'slow down', retryAfterSeconds),
        status: 429,
        message: RATE_LIMITED,
        retryAfter: String(retryAfterSeconds),
      },
      { error: new MobbinError('auth', 'Mobbin rejected the saved login.'), status: 502, message: 'Mobbin rejected the saved login.' },
      { error: new MobbinError('failed', 'Mobbin search failed (HTTP 500)'), status: 502, message: 'Mobbin search failed (HTTP 500)' },
      // A code added later without a route mapping still gets an answer.
      {
        error: new MobbinError('surprise' as MobbinErrorCode, 'Mobbin did something new'),
        status: 502,
        message: 'Mobbin did something new',
      },
    ];
    for (const { error, status, message, retryAfter } of cases) {
      const base = await start({ mobbin: failingService(error) });
      for (const [path, body] of [
        [SEARCH, { query: 'onboarding', platform: 'ios' }],
        [IMAGE, { screenId: SCREEN.id }],
      ] as const) {
        const response = await post(base, path, body);
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ error: message });
        expect(response.headers.get('retry-after')).toBe(retryAfter ?? null);
      }
    }
  });

  it('rejects an unknown screenId with 404', async () => {
    const service = fakeService();
    const base = await start({ mobbin: service });
    const response = await post(base, IMAGE, { screenId: 'never-searched' });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: UNKNOWN_SCREEN });
    expect(service.images).toEqual(['never-searched']);
  });
});
