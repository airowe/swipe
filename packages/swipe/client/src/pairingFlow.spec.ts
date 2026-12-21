import { afterEach, describe, expect, it } from 'bun:test';
import { clearPairing, getPairing, setPairingStorage, type Pairing } from './pairing';
import { createMemoryPairingStorage } from './pairingStorage';
import { resolvePairingFlow } from './pairingFlow';

afterEach(() => {
  setPairingStorage(null);
  clearPairing();
});

const SERVER = 'https://swipe.trycloudflare.com';

describe('resolvePairingFlow', () => {
  it('restores a stored pairing for the same server without exchanging anything', async () => {
    const storage = createMemoryPairingStorage();
    await storage.save({ serverUrl: SERVER, token: 'stored-token', expiresAt: 9_000_000_000_000, device: 'Ava' });
    setPairingStorage(storage);
    let exchanges = 0;
    const result = await resolvePairingFlow({
      bootstrap: { serverUrl: SERVER, code: 'used-code' },
      scriptUrl: 'https://metro.trycloudflare.com/m/secret/index.bundle',
      storage,
      exchange: async () => {
        exchanges += 1;
        throw new Error('must not exchange');
      },
    });
    expect(exchanges).toBe(0);
    expect(result).toEqual({
      source: 'stored',
      serverUrl: SERVER,
      notice: null,
      pairing: { serverUrl: SERVER, token: 'stored-token', expiresAt: 9_000_000_000_000, device: 'Ava' },
    });
    expect(getPairing()?.token).toBe('stored-token');
  });

  it('exchanges a bootstrap code, saves the pairing and shows the paired notice', async () => {
    const storage = createMemoryPairingStorage();
    setPairingStorage(storage);
    const calls: Array<[string, string]> = [];
    const result = await resolvePairingFlow({
      bootstrap: { serverUrl: SERVER, code: 'one-time' },
      scriptUrl: null,
      storage,
      exchange: async (serverUrl, code) => {
        calls.push([serverUrl, code]);
        return { serverUrl, token: 'device-token', device: 'Ava', expiresAt: 9_000_000_000_000 };
      },
    });
    expect(calls).toEqual([[SERVER, 'one-time']]);
    expect(result.source).toBe('bootstrap');
    expect(result.notice).toBe('Paired with Swipe at swipe.trycloudflare.com');
    expect(result.serverUrl).toBe(SERVER);
    expect(getPairing()?.token).toBe('device-token');
    await Promise.resolve();
    expect((await storage.load())?.token).toBe('device-token');
  });

  it('shows the server error when the bootstrap code was already used', async () => {
    const storage = createMemoryPairingStorage();
    setPairingStorage(storage);
    const result = await resolvePairingFlow({
      bootstrap: { serverUrl: SERVER, code: 'used' },
      scriptUrl: null,
      storage,
      exchange: async () => {
        throw new Error('Swipe: pairing failed: pairing code is invalid or expired');
      },
    });
    expect(result.source).toBe('error');
    expect(result.notice).toBe('Swipe: pairing failed: pairing code is invalid or expired');
    expect(result.pairing).toBeNull();
    expect(result.serverUrl).toBe(SERVER);
  });

  it('does nothing without a bootstrap or a stored pairing', async () => {
    const storage = createMemoryPairingStorage();
    setPairingStorage(storage);
    const result = await resolvePairingFlow({
      bootstrap: null,
      scriptUrl: 'http://127.0.0.1:8081/index.bundle',
      storage,
    });
    expect(result).toEqual({
      source: 'none',
      serverUrl: 'http://127.0.0.1:4318',
      notice: null,
      pairing: null,
    });
  });

  it('prefers an explicit serverUrl prop over the bootstrap address', async () => {
    const storage = createMemoryPairingStorage();
    setPairingStorage(storage);
    const result = await resolvePairingFlow({
      serverUrlProp: 'https://explicit.example',
      bootstrap: { serverUrl: SERVER, code: 'one-time' },
      scriptUrl: null,
      storage,
      exchange: async (serverUrl): Promise<Pairing> => ({ serverUrl, token: 'tok' }),
    });
    expect(result.serverUrl).toBe('https://explicit.example');
    expect(result.source).toBe('none');
  });
});
