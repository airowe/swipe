import { afterEach, describe, expect, it } from 'bun:test';
import {
  clearPairing,
  consumePairingBootstrap,
  exchangePairingCode,
  getPairing,
  hydratePairing,
  notifyPairingRejected,
  parsePairingBootstrap,
  parsePairingUrl,
  setPairing,
  setPairingStorage,
  subscribePairing,
} from './pairing';
import { createMemoryPairingStorage, type PairingStorage } from './pairingStorage';
import { fetchSwipeToken } from './redesignClient';

afterEach(() => {
  setPairingStorage(null);
  clearPairing();
});

describe('parsePairingUrl', () => {
  it('reads a custom-scheme pairing link with the code in the fragment', () => {
    expect(
      parsePairingUrl('swipeshop://pair?server=https%3A%2F%2Fabc.trycloudflare.com#code=one-time'),
    ).toEqual({ serverUrl: 'https://abc.trycloudflare.com', code: 'one-time' });
  });

  it('accepts an Expo Go path and a trailing slash on the server', () => {
    expect(
      parsePairingUrl('exp://127.0.0.1:8081/--/pair?server=http%3A%2F%2F127.0.0.1%3A4318%2F#code=abc'),
    ).toEqual({ serverUrl: 'http://127.0.0.1:4318', code: 'abc' });
  });

  it('reads the link with the URL of React Native, which has no host or path for a custom scheme', () => {
    const realUrl = globalThis.URL;
    globalThis.URL = class extends realUrl {
      override get hostname() {
        return this.protocol.startsWith('http') ? super.hostname : '';
      }
      override get pathname() {
        return this.protocol.startsWith('http') ? super.pathname : '/';
      }
    } as typeof URL;
    try {
      expect(parsePairingUrl('bareapp://pair?server=https%3A%2F%2Fa.test#code=x')).toEqual({
        serverUrl: 'https://a.test',
        code: 'x',
      });
    } finally {
      globalThis.URL = realUrl;
    }
  });

  it('rejects codes or tokens in the query string and other bad links', () => {
    expect(parsePairingUrl('swipeshop://pair?server=https%3A%2F%2Fa.test&code=abc')).toBeNull();
    expect(parsePairingUrl('swipeshop://pair?server=https%3A%2F%2Fa.test&token=abc#code=x')).toBeNull();
    expect(parsePairingUrl('swipeshop://pair?server=https%3A%2F%2Fa.test')).toBeNull();
    expect(parsePairingUrl('swipeshop://pair?server=ftp%3A%2F%2Fa.test#code=x')).toBeNull();
    expect(parsePairingUrl('swipeshop://other?server=https%3A%2F%2Fa.test#code=x')).toBeNull();
    expect(parsePairingUrl('not a url')).toBeNull();
  });
});

describe('exchangePairingCode', () => {
  it('posts the code in the body and returns the pairing', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ token: 'paired-token' }), { status: 200 });
    }) as unknown as typeof fetch;
    const pairing = await exchangePairingCode('https://abc.trycloudflare.com', 'one-time', fetchFn);
    expect(pairing).toEqual({ serverUrl: 'https://abc.trycloudflare.com', token: 'paired-token' });
    expect(calls[0].url).toBe('https://abc.trycloudflare.com/pair/exchange');
    expect(calls[0].url).not.toContain('one-time');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ code: 'one-time' });
  });

  it('surfaces the server error and rejects a missing token', async () => {
    const rejected = (async () =>
      new Response(JSON.stringify({ error: 'pairing code is invalid or expired' }), { status: 401 })) as unknown as typeof fetch;
    await expect(exchangePairingCode('https://a.test', 'bad', rejected)).rejects.toThrow(
      'pairing code is invalid or expired',
    );
    const empty = (async () => new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    await expect(exchangePairingCode('https://a.test', 'bad', empty)).rejects.toThrow('token');
  });
});

describe('pairing store and token lookup', () => {
  it('notifies subscribers and overrides the Metro token lookup', async () => {
    const seen: Array<string | null> = [];
    const unsubscribe = subscribePairing(() => seen.push(getPairing()?.token ?? null));
    setPairing({ serverUrl: 'https://abc.trycloudflare.com', token: 'paired-token' });
    expect(seen).toEqual(['paired-token']);
    const metro = (async () => {
      throw new Error('Metro must not be called when paired');
    }) as unknown as typeof fetch;
    expect(await fetchSwipeToken('http://127.0.0.1:8081', metro)).toBe('paired-token');
    unsubscribe();
    clearPairing();
    expect(getPairing()).toBeNull();
  });
});

describe('persistent pairing', () => {
  function recordingStorage(initial: unknown = null) {
    let saved: unknown = initial;
    let saves = 0;
    const storage: PairingStorage = {
      kind: 'memory',
      load: async () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
      save: async (next) => {
        saves += 1;
        saved = next ? JSON.parse(JSON.stringify(next)) : null;
      },
    };
    return {
      storage,
      saved: () => saved,
      saves: () => saves,
    };
  }

  it('saves the pairing on set and restores it for the same server address', async () => {
    const store = recordingStorage();
    setPairingStorage(store.storage);
    setPairing({ serverUrl: 'https://abc.trycloudflare.com', token: 'tok', expiresAt: 9_000_000_000_000, device: 'Ava' });
    await Promise.resolve();
    expect(store.saved()).toEqual({
      serverUrl: 'https://abc.trycloudflare.com',
      token: 'tok',
      expiresAt: 9_000_000_000_000,
      device: 'Ava',
    });
    clearPairing();
    await Promise.resolve();
    await Promise.resolve();
    expect(getPairing()).toBeNull();
    expect(store.saved()).toBeNull();
    await store.storage.save({
      serverUrl: 'https://abc.trycloudflare.com',
      token: 'tok',
      expiresAt: 9_000_000_000_000,
      device: 'Ava',
    });
    const restored = await hydratePairing('https://abc.trycloudflare.com', 1_000);
    expect(restored).toEqual({
      serverUrl: 'https://abc.trycloudflare.com',
      token: 'tok',
      expiresAt: 9_000_000_000_000,
      device: 'Ava',
    });
    expect(getPairing()).toEqual(restored);
  });

  it('keeps a stored pairing for its own server when the app starts against another one', async () => {
    const stored = { serverUrl: 'https://old.trycloudflare.com', token: 'old', expiresAt: 9_000_000_000_000 };
    const store = recordingStorage(stored);
    setPairingStorage(store.storage);
    expect(await hydratePairing('https://new.trycloudflare.com', 1_000)).toBeNull();
    expect(getPairing()).toBeNull();
    expect(store.saved()).toEqual(stored);
    expect(await hydratePairing(stored.serverUrl, 1_000)).toEqual(stored);
  });

  it('does not use an expired pairing and does not erase it either', async () => {
    const expired = { serverUrl: 'https://abc.trycloudflare.com', token: 'tok', expiresAt: 500 };
    const store = recordingStorage(expired);
    setPairingStorage(store.storage);
    expect(await hydratePairing(expired.serverUrl, 500)).toBeNull();
    expect(getPairing()).toBeNull();
    expect(store.saved()).toEqual(expired);
    setPairing(expired);
    await Promise.resolve();
    expect(getPairing(500)).toBeNull();
    await Promise.resolve();
    expect(store.saved()).toEqual(expired);
  });

  const paired = { serverUrl: 'https://abc.trycloudflare.com', token: 'tok' };
  const refusal = { status: 401, error: 'unauthorized', token: paired.token };

  it('clears the pairing and storage when the server rejects the credential', async () => {
    const store = recordingStorage();
    setPairingStorage(store.storage);
    setPairing(paired);
    await Promise.resolve();
    expect(notifyPairingRejected(paired.serverUrl, refusal)).toBe(true);
    expect(getPairing()).toBeNull();
    await Promise.resolve();
    expect(store.saved()).toBeNull();
  });

  it.each([
    { name: 'a server error', serverUrl: paired.serverUrl, change: { status: 500 } },
    { name: 'another server', serverUrl: 'https://other.trycloudflare.com', change: {} },
    { name: 'a proxy page', serverUrl: paired.serverUrl, change: { error: 'HTTP 401' } },
    { name: 'a service behind the server', serverUrl: paired.serverUrl, change: { error: 'Figma rejected the access token.' } },
    { name: 'a request sent before pairing', serverUrl: paired.serverUrl, change: { token: undefined } },
    { name: 'a request sent with an older credential', serverUrl: paired.serverUrl, change: { token: 'older' } },
  ])('keeps the pairing after a refusal from $name', async ({ serverUrl, change }) => {
    const store = recordingStorage();
    setPairingStorage(store.storage);
    setPairing(paired);
    await Promise.resolve();
    expect(notifyPairingRejected(serverUrl, { ...refusal, ...change })).toBe(false);
    await Promise.resolve();
    expect(getPairing()).toEqual(paired);
    expect(store.saved()).toEqual(paired);
  });

  it('keeps working in memory when no storage module exists', async () => {
    setPairingStorage(createMemoryPairingStorage());
    setPairing({ serverUrl: 'https://abc.trycloudflare.com', token: 'tok' });
    expect(getPairing()?.token).toBe('tok');
    clearPairing();
    expect(getPairing()).toBeNull();
  });
});

describe('pairing bootstrap injected into the bundle', () => {
  it('parses a valid bootstrap and ignores bad shapes', () => {
    expect(parsePairingBootstrap({ serverUrl: 'https://abc.trycloudflare.com/', code: 'c' })).toEqual({
      serverUrl: 'https://abc.trycloudflare.com',
      code: 'c',
    });
    expect(parsePairingBootstrap({ serverUrl: 'https://abc.trycloudflare.com' })).toEqual({
      serverUrl: 'https://abc.trycloudflare.com',
    });
    expect(parsePairingBootstrap({ serverUrl: 'ftp://a.test', code: 'c' })).toBeNull();
    expect(parsePairingBootstrap({ serverUrl: 'https://a.test', code: 3 })).toBeNull();
    expect(parsePairingBootstrap(null)).toBeNull();
  });

  it('reads the bootstrap once and removes it from the global object', () => {
    const globalObject: Record<string, unknown> = {
      __SWIPE_PAIRING__: { serverUrl: 'https://abc.trycloudflare.com', code: 'c' },
    };
    expect(consumePairingBootstrap(globalObject)).toEqual({
      serverUrl: 'https://abc.trycloudflare.com',
      code: 'c',
    });
    expect(globalObject.__SWIPE_PAIRING__).toBeUndefined();
    expect(consumePairingBootstrap(globalObject)).toBeNull();
  });
});

describe('exchangePairingCode with device metadata', () => {
  it('keeps the device label and expiry returned by the server', async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({ token: 'paired-token', device: 'Ava', expiresAt: 42 }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const pairing = await exchangePairingCode('https://abc.trycloudflare.com', 'one-time', fetchFn);
    expect(pairing).toEqual({
      serverUrl: 'https://abc.trycloudflare.com',
      token: 'paired-token',
      device: 'Ava',
      expiresAt: 42,
    });
  });
});
