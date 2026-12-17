import { describe, expect, it } from 'bun:test';
import { revealOffset } from './demoLayout';

describe('revealOffset', () => {
  it.each([
    [131, 76, 55],
    [62, 76, 0],
    [76, 76, 0],
    [0, 76, 0],
    [-40, 76, 0],
  ])('scrolls a component at top=%d to at least topInset=%d (offset %d)', (frameTop, topInset, expected) => {
    expect(revealOffset(frameTop, topInset)).toBe(expected);
  });
});
