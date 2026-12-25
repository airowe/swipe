import { describe, expect, it } from 'bun:test';
import { isAccessibilityText, linesAtScale, textHeight, scaledSize } from './textScale';

// Line height over font size: San Francisco, and Roboto with Android's font padding.
const TALLEST_LINE = 1.33;

describe('textHeight', () => {
  it.each([
    { fontSize: 14, fontScale: 1, lines: 1, expected: 19 },
    { fontSize: 14, fontScale: 2, lines: 1, expected: 38 },
    { fontSize: 14, fontScale: 2, lines: 2, expected: 76 },
    { fontSize: 11, fontScale: 3.571, lines: 1, expected: 54 },
  ])('$lines line(s) of $fontSize point text at $fontScale take $expected points', (input) => {
    const { fontSize, fontScale, lines, expected } = input;
    expect(textHeight(fontSize, fontScale, lines)).toBe(expected);
    expect(expected).toBeGreaterThanOrEqual(fontSize * fontScale * lines * TALLEST_LINE);
  });
});

describe('linesAtScale', () => {
  it.each([
    { lines: 1, fontScale: 0.823, expected: 1 },
    { lines: 1, fontScale: 1, expected: 1 },
    { lines: 1, fontScale: 1.353, expected: 2 },
    { lines: 2, fontScale: 1, expected: 2 },
    { lines: 2, fontScale: 3.1, expected: 7 },
  ])('text cut at $lines line(s) gets $expected at $fontScale', ({ lines, fontScale, expected }) => {
    expect(linesAtScale(lines, fontScale)).toBe(expected);
  });
});

describe('isAccessibilityText', () => {
  it.each([
    [1, false],
    [1.353, false],
    [1.786, true],
    [3.571, true],
  ])('%p: %p', (fontScale, expected) => {
    expect(isAccessibilityText(fontScale)).toBe(expected);
  });
});

describe('scaledSize', () => {
  it.each([
    { fontScale: 0.823, expected: 32 },
    { fontScale: 1, expected: 32 },
    { fontScale: 2, expected: 64 },
    { fontScale: 3.1, expected: 99 },
  ])('a 32 point column of text is $expected wide at $fontScale', ({ fontScale, expected }) => {
    expect(scaledSize(32, fontScale)).toBe(expected);
  });
});
