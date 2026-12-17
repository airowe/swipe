import { describe, expect, it } from 'bun:test';
import { scrollAdjustment } from './scrollIntoView';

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
