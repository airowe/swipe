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

// A box that has this size around text at the normal text size, and never a smaller one.
export function scaledSize(size: number, fontScale: number): number {
  return Math.round(size * Math.max(1, fontScale));
}

// Between iOS's largest ordinary text size (1.353) and its smallest accessibility size (1.786).
const ACCESSIBILITY_TEXT_SCALE = 1.7;

export function isAccessibilityText(fontScale: number): boolean {
  return fontScale >= ACCESSIBILITY_TEXT_SCALE;
}
