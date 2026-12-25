import { afterEach, describe, expect, it, mock } from 'bun:test';
import { reactNativeStub, setWindow } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { linesAtScale, textHeight, useFontScale } = await import('./textScale');

// Line height over font size: San Francisco, and Roboto with Android's font padding.
const TALLEST_LINE = 1.33;

afterEach(() => setWindow());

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

describe('useFontScale', () => {
  it('follows the text size of the phone', () => {
    const hook = renderHook(() => useFontScale());
    expect(hook.current).toBe(1);
    setWindow({ fontScale: 3.1 });
    hook.rerender();
    expect(hook.current).toBe(3.1);
    hook.unmount();
  });
});
