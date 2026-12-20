import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'bun:test';
import { encodeQr, renderQrTerminal } from './qr';

function qrencodeMatrix(text: string): boolean[][] | null {
  const result = spawnSync('qrencode', ['-t', 'ASCII', '-l', 'M', '-m', '0', '-o', '-', text], {
    encoding: 'utf8',
  });
  if (result.status !== 0) return null;
  return result.stdout
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => {
      const cells: boolean[] = [];
      for (let index = 0; index < line.length; index += 2) {
        cells.push(line.slice(index, index + 2) === '##');
      }
      return cells;
    });
}

describe('QR encoder', () => {
  it('renders a square matrix with finder patterns and a quiet zone', () => {
    const qr = encodeQr('hello');
    expect(qr.version).toBe(1);
    expect(qr.modules).toHaveLength(21);
    for (const row of qr.modules) expect(row).toHaveLength(21);
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[0][6]).toBe(true);
    expect(qr.modules[6][0]).toBe(true);
    const rendered = renderQrTerminal(qr.modules);
    expect(rendered.split('\n').length).toBeGreaterThan(10);
    expect(rendered).toContain('▀');
  });

  it('matches qrencode for short and long pairing links when qrencode is installed', () => {
    const samples = [
      'hello',
      'swipeshop://pair?server=https%3A%2F%2Fabc-def-123.trycloudflare.com#code=AbCdEfGhIjKlMnOpQrStUv',
    ];
    const formatCoords: Array<[number, number]> = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (const sample of samples) {
      const expected = qrencodeMatrix(sample);
      if (!expected) continue;
      let format = 0;
      formatCoords.forEach(([x, y], index) => {
        if (expected[y][x]) format |= 1 << index;
      });
      const unmasked = format ^ 0x5412;
      expect((unmasked >> 13) & 3).toBe(0);
      const mask = (unmasked >> 10) & 7;
      expect(encodeQr(sample, { mask }).modules).toEqual(expected);
      const auto = encodeQr(sample);
      expect(auto.modules[0][0]).toBe(true);
    }
  });
});
