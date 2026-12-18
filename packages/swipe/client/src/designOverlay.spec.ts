import { describe, expect, it } from 'bun:test';
import {
  aspectMatches,
  opacityFromPosition,
  overlayBox,
  overlayClip,
  overlayShowing,
  relativeAspectDifference,
} from './designOverlay';

describe('relativeAspectDifference', () => {
  it('is zero for the same aspect ratio', () => {
    expect(relativeAspectDifference({ width: 400, height: 200 }, { width: 800, height: 400 })).toBe(0);
  });

  it('measures the difference relative to the component', () => {
    expect(
      relativeAspectDifference({ width: 400, height: 200 }, { width: 500, height: 200 }),
    ).toBeCloseTo(0.25, 6);
    expect(
      relativeAspectDifference({ width: 400, height: 200 }, { width: 200, height: 200 }),
    ).toBeCloseTo(0.5, 6);
  });

  it('returns null when either box has no area', () => {
    expect(relativeAspectDifference({ width: 0, height: 200 }, { width: 400, height: 200 })).toBeNull();
    expect(relativeAspectDifference({ width: 400, height: 200 }, { width: 400, height: 0 })).toBeNull();
  });
});

describe('aspectMatches', () => {
  it.each([
    ['exact ratio', { width: 400, height: 200 }, { width: 200, height: 100 }, true],
    ['within 25% wider', { width: 400, height: 200 }, { width: 500, height: 200 }, true],
    ['exactly 25% wider', { width: 100, height: 100 }, { width: 125, height: 100 }, true],
    ['just over 25% wider', { width: 100, height: 100 }, { width: 126, height: 100 }, false],
    ['within 25% narrower', { width: 100, height: 100 }, { width: 75, height: 100 }, true],
    ['just under 25% narrower', { width: 100, height: 100 }, { width: 74, height: 100 }, false],
    ['portrait image against a wide card', { width: 370, height: 200 }, { width: 1170, height: 2532 }, false],
  ])('%s', (_, frame, image, expected) => {
    expect(aspectMatches(frame, image)).toBe(expected);
  });

  it('does not match when a box has no area', () => {
    expect(aspectMatches({ width: 0, height: 200 }, { width: 400, height: 200 })).toBe(false);
    expect(aspectMatches({ width: 400, height: 200 }, { width: 0, height: 0 })).toBe(false);
  });
});

describe('overlayBox', () => {
  it('fits the image to the component width keeping its aspect ratio', () => {
    const box = overlayBox(
      { left: 16, top: 100, width: 370, height: 200 },
      { width: 740, height: 600 },
    );
    expect(box).toEqual({ left: 16, top: 100, width: 370, height: 300 });
  });

  it('scales down tall images and keeps the frame origin', () => {
    const box = overlayBox(
      { left: 20, top: 50, width: 300, height: 400 },
      { width: 100, height: 200 },
    );
    expect(box).toEqual({ left: 20, top: 50, width: 300, height: 600 });
  });
});

describe('overlayClip', () => {
  it('clips a tall image to the component height', () => {
    const clip = overlayClip(
      { left: 16, top: 100, width: 370, height: 200 },
      { width: 370, height: 800 },
    );
    expect(clip).toEqual({ left: 16, top: 100, width: 370, height: 200 });
  });

  it('keeps the image height when it is shorter than the component', () => {
    const clip = overlayClip(
      { left: 16, top: 100, width: 370, height: 500 },
      { width: 370, height: 300 },
    );
    expect(clip).toEqual({ left: 16, top: 100, width: 370, height: 300 });
  });
});

describe('overlayShowing', () => {
  it('shows the overlay when a reference image is attached and visible', () => {
    expect(overlayShowing(true, true, 'ready')).toBe(true);
    expect(overlayShowing(true, true, 'streaming')).toBe(true);
  });

  it('hides the overlay when no reference image is attached', () => {
    expect(overlayShowing(false, true, 'ready')).toBe(false);
  });

  it('hides the overlay when the user turns it off', () => {
    expect(overlayShowing(true, false, 'ready')).toBe(false);
  });

  it('hides the overlay once the version is kept', () => {
    expect(overlayShowing(true, true, 'kept')).toBe(false);
  });
});

describe('opacityFromPosition', () => {
  it.each([
    [0, 100, 0],
    [50, 100, 0.5],
    [100, 100, 1],
    [150, 100, 1],
    [-20, 100, 0],
    [33, 100, 0.33],
  ])('x=%d over width=%d gives %p', (x, width, expected) => {
    expect(opacityFromPosition(x, width)).toBe(expected);
  });

  it('falls back to 0 for a zero width', () => {
    expect(opacityFromPosition(10, 0)).toBe(0);
  });
});
