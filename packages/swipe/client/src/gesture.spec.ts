import { describe, expect, it } from 'bun:test';
import { isTap } from './gesture';

describe('isTap', () => {
  it.each([
    [10, 10, 12, 11, true],
    [10, 10, 10, 10, true],
    [10, 10, 18, 18, true],
    [10, 10, 40, 10, false],
    [10, 10, 10, 40, false],
  ])('start (%d,%d) to (%d,%d) is tap=%p', (x1, y1, x2, y2, expected) => {
    expect(isTap({ x: x1, y: y1 }, { x: x2, y: y2 })).toBe(expected);
  });
});
