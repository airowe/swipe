import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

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
