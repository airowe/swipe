import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const DEFAULT_PAIRING_TTL_MS = 10 * 60_000;

export type PairingStore = {
  createCode: () => string;
  redeem: (code: string) => boolean;
  expiresAt: () => number | null;
};

export function createPairingStore(options: {
  ttlMs?: number;
  now?: () => number;
  randomCode?: () => string;
} = {}): PairingStore {
  const ttlMs = options.ttlMs ?? DEFAULT_PAIRING_TTL_MS;
  const now = options.now ?? Date.now;
  const randomCode = options.randomCode ?? (() => randomBytes(16).toString('base64url'));
  let active: { hash: Buffer; expiresAt: number } | null = null;

  return {
    createCode() {
      const code = randomCode();
      active = {
        hash: createHash('sha256').update(code, 'utf8').digest(),
        expiresAt: now() + ttlMs,
      };
      return code;
    },
    redeem(code: string) {
      if (!active) return false;
      if (now() > active.expiresAt) {
        active = null;
        return false;
      }
      const provided = createHash('sha256').update(code, 'utf8').digest();
      const matches = timingSafeEqual(active.hash, provided);
      if (matches) active = null;
      return matches;
    },
    expiresAt() {
      if (!active) return null;
      return active.expiresAt;
    },
  };
}

export function buildPairingLink(input: { scheme: string; serverUrl: string; code: string }): string {
  const scheme = input.scheme.replace(/[^a-zA-Z0-9+.-]/g, '') || 'expo-swipe';
  return `${scheme}://pair?server=${encodeURIComponent(input.serverUrl)}#code=${encodeURIComponent(input.code)}`;
}

export function buildOneLink(input: { scheme: string; manifestUrl: string }): string {
  const scheme = input.scheme.replace(/[^a-zA-Z0-9+.-]/g, '') || 'expo-swipe';
  return `${scheme}://?__expo_url=${encodeURIComponent(input.manifestUrl)}`;
}

export async function readPairScheme(root: string, explicit?: string): Promise<string | null> {
  if (explicit && explicit.trim()) return explicit.trim();
  for (const name of ['app.json', 'app.config.json']) {
    try {
      const text = await readFile(join(root, name), 'utf8');
      const parsed = JSON.parse(text) as { expo?: { scheme?: unknown } };
      const scheme = parsed?.expo?.scheme;
      if (typeof scheme === 'string' && scheme.trim()) return scheme.trim();
      if (Array.isArray(scheme)) {
        const first = scheme.find((item): item is string => typeof item === 'string' && item.trim() !== '');
        if (first) return first.trim();
      }
    } catch {
      // try the next config file
    }
  }
  return null;
}
