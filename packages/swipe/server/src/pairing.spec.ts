import { describe, expect, it } from 'bun:test';
import { buildPairingLink, readPairScheme } from './pairing';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('buildPairingLink', () => {
  it('puts the one-time code in the fragment and never the token or query code', () => {
    const link = buildPairingLink({
      scheme: 'swipeshop',
      serverUrl: 'https://abc-def.trycloudflare.com',
      code: 'one-time-code-123',
    });
    expect(link).toBe(
      'swipeshop://pair?server=https%3A%2F%2Fabc-def.trycloudflare.com#code=one-time-code-123',
    );
    const url = new URL(link);
    expect(url.searchParams.get('code')).toBeNull();
    expect(url.hash).toBe('#code=one-time-code-123');
    expect(link).not.toContain('token');
  });
});

describe('readPairScheme', () => {
  it('reads expo.scheme from app.json and lets an explicit value win', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swipe-scheme-'));
    try {
      writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo: { scheme: 'swipeshop' } }));
      expect(await readPairScheme(dir)).toBe('swipeshop');
      expect(await readPairScheme(dir, 'custom')).toBe('custom');
      const arrayDir = join(dir, 'array');
      mkdirSync(arrayDir);
      writeFileSync(join(arrayDir, 'app.json'), JSON.stringify({ expo: { scheme: ['first', 'second'] } }));
      expect(await readPairScheme(arrayDir)).toBe('first');
      const emptyDir = join(dir, 'empty');
      mkdirSync(emptyDir);
      expect(await readPairScheme(emptyDir)).toBeNull();
      writeFileSync(join(emptyDir, 'app.json'), JSON.stringify({ expo: { scheme: ' ' } }));
      expect(await readPairScheme(emptyDir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
