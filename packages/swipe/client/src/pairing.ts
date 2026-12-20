import { useEffect, useState } from 'react';

export type Pairing = {
  serverUrl: string;
  token: string;
};

export type PairingLink = {
  serverUrl: string;
  code: string;
};

let current: Pairing | null = null;
const listeners = new Set<() => void>();

export function getPairing(): Pairing | null {
  return current;
}

export function setPairing(next: Pairing | null): void {
  current = next;
  for (const listener of listeners) listener();
}

export function clearPairing(): void {
  setPairing(null);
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

export function parsePairingUrl(raw: string): PairingLink | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, '');
  const isPairPath =
    url.hostname.toLowerCase() === 'pair' ||
    path === '/pair' ||
    path.endsWith('/--/pair');
  if (!isPairPath) return null;
  if (url.searchParams.has('token') || url.searchParams.has('code')) return null;
  const serverRaw = url.searchParams.get('server');
  if (!serverRaw) return null;
  let server: URL;
  try {
    server = new URL(serverRaw);
  } catch {
    return null;
  }
  if (server.protocol !== 'https:' && server.protocol !== 'http:') return null;
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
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
  const body = (await response.json()) as { token?: unknown };
  if (typeof body.token !== 'string' || !body.token) {
    throw new Error('Swipe: pairing failed: server did not return a token');
  }
  return { serverUrl, token: body.token };
}
