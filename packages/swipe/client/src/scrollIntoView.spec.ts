import { describe, expect, it } from 'bun:test';
import { dragScrollTarget, scrollAdjustment } from './scrollIntoView';

describe('scrollAdjustment', () => {
  it.each([
    // frameTop, frameBottom, visibleTop, visibleBottom, expected delta
    [200, 400, 62, 785, 0],
    [62, 785, 62, 785, 0],
    [600, 840, 62, 785, 55],
    [600, 900, 62, 785, 115],
    [10, 100, 62, 785, -52],
    [10, 900, 62, 785, -52],
  ])(
    'frame %d..%d in %d..%d scrolls by %d',
    (frameTop, frameBottom, visibleTop, visibleBottom, expected) => {
      expect(scrollAdjustment({ frameTop, frameBottom, visibleTop, visibleBottom })).toBe(expected);
    },
  );
});

describe('dragScrollTarget', () => {
  it('moves the content with the finger', () => {
    expect(dragScrollTarget(100, 500, 500)).toBe(100);
    expect(dragScrollTarget(100, 500, 400)).toBe(200);
    expect(dragScrollTarget(100, 500, 550)).toBe(50);
  });

  it('never scrolls above the top of the content', () => {
    expect(dragScrollTarget(20, 500, 550)).toBe(0);
    expect(dragScrollTarget(0, 500, 600)).toBe(0);
  });
});
