import { describe, expect, it } from 'bun:test';
import { frameMoved, outlineFrame, type SelectionFrame } from './selectionFrame';

const tapFrame: SelectionFrame = { left: 11, top: 750, width: 380, height: 144 };
const scrolledFrame: SelectionFrame = { left: 11, top: 597, width: 380, height: 144 };

describe('outlineFrame', () => {
  it('follows the latest measured frame after the page scrolls instead of the tap-time frame', () => {
    expect(outlineFrame(tapFrame, scrolledFrame)).toEqual(scrolledFrame);
    expect(outlineFrame(tapFrame, scrolledFrame)?.top).toBe(597);
  });

  it('follows a measured size change from a live Adjust edit', () => {
    const resized: SelectionFrame = { left: 11, top: 597, width: 320, height: 120 };
    expect(outlineFrame(tapFrame, resized)).toEqual(resized);
  });

  it('falls back to the tap-time frame before the first measurement arrives', () => {
    expect(outlineFrame(tapFrame, null)).toEqual(tapFrame);
    expect(outlineFrame(tapFrame, undefined)).toEqual(tapFrame);
  });

  it('returns null when there is no frame at all', () => {
    expect(outlineFrame(null, null)).toBeNull();
    expect(outlineFrame(undefined, undefined)).toBeNull();
  });
});

describe('frameMoved', () => {
  it('reports a move when there is no previous frame yet', () => {
    expect(frameMoved(null, scrolledFrame)).toBe(true);
  });

  it('reports no move for the same frame within sub-pixel noise', () => {
    expect(frameMoved(scrolledFrame, { ...scrolledFrame })).toBe(false);
    expect(frameMoved(scrolledFrame, { ...scrolledFrame, top: 597.2 })).toBe(false);
  });

  it('reports a move when position or size changes', () => {
    expect(frameMoved(tapFrame, scrolledFrame)).toBe(true);
    expect(frameMoved(scrolledFrame, { ...scrolledFrame, left: 20 })).toBe(true);
    expect(frameMoved(scrolledFrame, { ...scrolledFrame, width: 340 })).toBe(true);
    expect(frameMoved(scrolledFrame, { ...scrolledFrame, height: 160 })).toBe(true);
  });
});
