import { describe, expect, test } from 'bun:test';
import { BRAND_ICON_SIZE, BRAND_ICON_URI } from './brandIconData';

const PNG_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_WIDTH_OFFSET = 16;
const IHDR_HEIGHT_OFFSET = 20;
const MAX_BUNDLED_BYTES = 40_000;

function decodeIcon(): Buffer {
  return Buffer.from(BRAND_ICON_URI.slice(PNG_PREFIX.length), 'base64');
}

describe('brand icon', () => {
  test('is an inline PNG so no asset pipeline is needed', () => {
    expect(BRAND_ICON_URI.startsWith(PNG_PREFIX)).toBe(true);
    expect([...decodeIcon().subarray(0, PNG_SIGNATURE.length)]).toEqual(PNG_SIGNATURE);
  });

  test('is square at the declared pixel size', () => {
    const png = decodeIcon();
    expect(png.readUInt32BE(IHDR_WIDTH_OFFSET)).toBe(BRAND_ICON_SIZE);
    expect(png.readUInt32BE(IHDR_HEIGHT_OFFSET)).toBe(BRAND_ICON_SIZE);
  });

  test('stays small enough to ship inside the client bundle', () => {
    const bytes = decodeIcon().length;
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(MAX_BUNDLED_BYTES);
  });
});
