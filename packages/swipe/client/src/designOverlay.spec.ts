import { describe, expect, it } from 'bun:test';
import { opacityFromPosition, overlayBox, overlayClip, overlayShowing } from './designOverlay';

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
