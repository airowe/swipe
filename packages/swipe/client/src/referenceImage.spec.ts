import { describe, expect, it } from 'bun:test';
import {
  base64Bytes,
  canAddToComponent,
  effectiveImageMode,
  fitWithin,
  inspirationLabel,
  MAX_REFERENCE_IMAGE_BYTES,
  MAX_REFERENCE_IMAGE_DIMENSION,
  type ReferenceImage,
} from './referenceImage';

describe('inspirationLabel', () => {
  const plain: ReferenceImage = { base64: 'aGVsbG8=', mimeType: 'image/png', width: 10, height: 20 };

  it('labels a Mobbin inspiration and returns null for a plain image', () => {
    const mobbin: ReferenceImage = {
      ...plain,
      inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' },
    };
    expect(inspirationLabel(mobbin)).toBe('Inspiration: Airbnb (Mobbin)');
    expect(inspirationLabel(plain)).toBeNull();
  });
});

describe('Mobbin images cannot be added to the component', () => {
  const plain: ReferenceImage = { base64: 'aGVsbG8=', mimeType: 'image/png', width: 10, height: 20 };
  const mobbin: ReferenceImage = {
    ...plain,
    inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' },
  };

  it.each([
    ['a plain image', true, plain],
    ['a Mobbin inspiration', false, mobbin],
    ['no image', false, null],
  ] as const)('canAddToComponent for %s is %p', (_label, expected, image) => {
    expect(canAddToComponent(image)).toBe(expected);
  });

  it.each([
    ['add', 'a plain image', 'add', plain],
    ['reference', 'a plain image', 'reference', plain],
    ['add', 'a Mobbin inspiration', 'reference', mobbin],
    ['reference', 'a Mobbin inspiration', 'reference', mobbin],
    ['add', 'no image', 'reference', null],
  ] as const)('effectiveImageMode %p with %s resolves to %p', (mode, _label, expected, image) => {
    expect(effectiveImageMode(mode, image)).toBe(expected);
  });
});

describe('fitWithin', () => {
  it('keeps small images unchanged', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it.each([
    [4000, 3000, 1280, 960],
    [3000, 4000, 960, 1280],
    [2560, 2560, 1280, 1280],
    [1280, 500, 1280, 500],
  ])('scales %dx%d to %dx%d', (w, h, ew, eh) => {
    expect(fitWithin(w, h)).toEqual({ width: ew, height: eh });
    expect(Math.max(ew, eh)).toBeLessThanOrEqual(MAX_REFERENCE_IMAGE_DIMENSION);
  });
});

describe('base64Bytes', () => {
  it('counts decoded bytes', () => {
    expect(base64Bytes('aGVsbG8=')).toBe(5);
    expect(base64Bytes('')).toBe(0);
  });

  it('keeps a sane phone limit below the server limit', () => {
    expect(MAX_REFERENCE_IMAGE_BYTES).toBeLessThan(4 * 1024 * 1024);
    expect(MAX_REFERENCE_IMAGE_DIMENSION).toBe(1280);
  });
});
