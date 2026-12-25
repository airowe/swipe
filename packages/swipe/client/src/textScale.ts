import { useWindowDimensions } from 'react-native';

// Room for a line of text over its font size, a little more than either platform's system font takes.
const LINE_ROOM = 1.35;

// Height that fits this many lines of text at the phone's text size.
export function textHeight(fontSize: number, fontScale: number, lines = 1): number {
  return Math.ceil(fontSize * fontScale * LINE_ROOM) * lines;
}

// Text that fits a number of lines at the normal text size needs about this many at a larger one.
export function linesAtScale(lines: number, fontScale: number): number {
  return Math.max(lines, Math.ceil(lines * fontScale));
}

// The phone's text size setting: 1 is normal, 3.571 the largest on iOS. Updates when it changes.
export function useFontScale(): number {
  return useWindowDimensions().fontScale;
}
