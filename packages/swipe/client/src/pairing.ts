import { useEffect, useState } from 'react';
import type { PairingStorage } from './pairingStorage';

export type Pairing = {
  serverUrl: string;
  token: string;
  expiresAt?: number;
  device?: string;
};

export type PairingLink = {
  serverUrl: string;
  code: string;
};

export type PairingBootstrap = {
  serverUrl: string;
  code?: string;
};

let current: Pairing | null = null;
let storage: PairingStorage | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function persist(next: Pairing | null): void {
  if (!storage) return;
  const adapter = storage;
  void adapter.save(next).catch(() => {});
}

function isExpired(pairing: Pairing, now: number): boolean {
  return pairing.expiresAt !== undefined && pairing.expiresAt <= now;
}

export function setPairingStorage(next: PairingStorage | null): void {
  storage = next;
}

export function getPairingStorage(): PairingStorage | null {
  return storage;
}

export function getPairing(now: number = Date.now()): Pairing | null {
  if (current && isExpired(current, now)) {
    current = null;
    return null;
  }
  return current;
}

export function setPairing(next: Pairing | null): void {
  current = next;
  persist(next);
  notify();
}

export function clearPairing(): void {
  current = null;
  persist(null);
  notify();
}

export async function hydratePairing(
  expectedServerUrl: string,
  now: number = Date.now(),
): Promise<Pairing | null> {
  if (!storage) return null;
  const stored = await storage.load();
  if (!stored) return null;
  if (stored.serverUrl !== expectedServerUrl || (stored.expiresAt !== undefined && stored.expiresAt <= now)) {
    return null;
  }
  const pairing: Pairing = {
    serverUrl: stored.serverUrl,
    token: stored.token,
    ...(stored.expiresAt !== undefined ? { expiresAt: stored.expiresAt } : {}),
    ...(stored.device !== undefined ? { device: stored.device } : {}),
  };
  current = pairing;
  notify();
  return pairing;
}

export type Refusal = { status: number; error: string; token: string | undefined };

const SERVER_UNAUTHORIZED = 'unauthorized';

// Only the Swipe server's own refusal of the current credential unpairs. A proxy
// in front of it, a service behind it and a request sent with another credential
// can all end in a 401 too.
export function notifyPairingRejected(serverUrl: string, { status, error, token }: Refusal): boolean {
  if (status !== 401 || error !== SERVER_UNAUTHORIZED) return false;
  if (!current || current.serverUrl !== serverUrl || current.token !== token) return false;
  clearPairing();
  return true;
}

export function parsePairingBootstrap(raw: unknown): PairingBootstrap | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as { serverUrl?: unknown; code?: unknown };
  if (typeof record.serverUrl !== 'string') return null;
  let server: URL;
  try {
    server = new URL(record.serverUrl);
  } catch {
    return null;
  }
  if (server.protocol !== 'https:' && server.protocol !== 'http:') return null;
  if (record.code !== undefined && (typeof record.code !== 'string' || !record.code)) return null;
  return {
    serverUrl: server.toString().replace(/\/+$/, ''),
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
  };
}

export function consumePairingBootstrap(
  globalObject: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): PairingBootstrap | null {
  const raw = globalObject.__SWIPE_PAIRING__;
  if (raw === undefined) return null;
  delete globalObject.__SWIPE_PAIRING__;
  return parsePairingBootstrap(raw);
}

export function subscribePairing(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePairing(): Pairing | null {
  const [value, setValue] = useState<Pairing | null>(getPairing);
  useEffect(() => {
    setValue(getPairing());
    return subscribePairing(() => setValue(getPairing()));
  }, []);
  return value;
}

// React Native's own URL reads a host and a path from http links only, and a bare
// app has no other, so the parts of a custom-scheme link are split out here.
const LINK_PARTS = /^[a-z][a-z\d+.-]*:\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i;

export function parsePairingUrl(raw: string): PairingLink | null {
  const parts = LINK_PARTS.exec(raw.trim());
  if (!parts) return null;
  const [, host, rawPath, query = '', fragment = ''] = parts;
  const path = rawPath.replace(/\/+$/, '');
  const isPairPath =
    host.toLowerCase() === 'pair' ||
    path === '/pair' ||
    path.endsWith('/--/pair');
  if (!isPairPath) return null;
  let search: URLSearchParams;
  let hashParams: URLSearchParams;
  try {
    search = new URLSearchParams(query);
    hashParams = new URLSearchParams(fragment);
  } catch {
    return null;
  }
  if (search.has('token') || search.has('code')) return null;
  const serverRaw = search.get('server');
  if (!serverRaw) return null;
  let server: URL;
  try {
    server = new URL(serverRaw);
  } catch {
    return null;
  }
  if (server.protocol !== 'https:' && server.protocol !== 'http:') return null;
  const code = hashParams.get('code');
  if (!code) return null;
  return {
    serverUrl: server.toString().replace(/\/+$/, ''),
    code,
  };
}

export async function exchangePairingCode(
  serverUrl: string,
  code: string,
  fetchFn: typeof fetch = fetch,
): Promise<Pairing> {
  const response = await fetchFn(`${serverUrl}/pair/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the status code
    }
    throw new Error(`Swipe: pairing failed: ${message}`);
  }
  const body = (await response.json()) as { token?: unknown; device?: unknown; expiresAt?: unknown };
  if (typeof body.token !== 'string' || !body.token) {
    throw new Error('Swipe: pairing failed: server did not return a token');
  }
  return {
    serverUrl,
    token: body.token,
    ...(typeof body.device === 'string' && body.device ? { device: body.device } : {}),
    ...(typeof body.expiresAt === 'number' ? { expiresAt: body.expiresAt } : {}),
  };
}
