import { afterEach, describe, expect, it } from 'bun:test';
import {
  clearPairing,
  exchangePairingCode,
  getPairing,
  parsePairingUrl,
  setPairing,
  subscribePairing,
} from './pairing';
import { fetchSwipeToken } from './redesignClient';

afterEach(() => clearPairing());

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
