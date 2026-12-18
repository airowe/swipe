import { describe, expect, it } from 'bun:test';
import { sliderPositionFromValue, sliderValueFromPosition } from './sliderMath';

describe('sliderValueFromPosition', () => {
  it('maps position to a stepped value inside the range', () => {
    expect(sliderValueFromPosition(0, 100, 0, 40, 1)).toBe(0);
    expect(sliderValueFromPosition(50, 100, 0, 40, 1)).toBe(20);
    expect(sliderValueFromPosition(100, 100, 0, 40, 1)).toBe(40);
    expect(sliderValueFromPosition(33, 100, 0, 40, 1)).toBe(13);
    expect(sliderValueFromPosition(50, 100, 0, 40, 4)).toBe(20);
    expect(sliderValueFromPosition(13, 100, 0, 40, 4)).toBe(4);
  });

  it('clamps out-of-range positions and handles a zero-width track', () => {
    expect(sliderValueFromPosition(-20, 100, 0, 40, 1)).toBe(0);
    expect(sliderValueFromPosition(500, 100, 0, 40, 1)).toBe(40);
    expect(sliderValueFromPosition(50, 0, 0, 40, 1)).toBe(0);
  });
});

describe('sliderPositionFromValue', () => {
  it('maps a value to a 0..1 position clamped to the range', () => {
    expect(sliderPositionFromValue(0, 0, 40)).toBe(0);
    expect(sliderPositionFromValue(20, 0, 40)).toBe(0.5);
    expect(sliderPositionFromValue(40, 0, 40)).toBe(1);
    expect(sliderPositionFromValue(999, 0, 40)).toBe(1);
    expect(sliderPositionFromValue(-5, 0, 40)).toBe(0);
  });
});
