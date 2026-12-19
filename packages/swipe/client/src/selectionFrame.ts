export type SelectionFrame = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export const SELECTION_FRAME_POLL_MS = 100;
const FRAME_EPSILON = 0.5;

export function outlineFrame(
  selectionFrame: SelectionFrame | null | undefined,
  measuredFrame: SelectionFrame | null | undefined,
): SelectionFrame | null {
  return measuredFrame ?? selectionFrame ?? null;
}

export function frameMoved(
  current: SelectionFrame | null,
  next: SelectionFrame,
  tolerance = FRAME_EPSILON,
): boolean {
  if (!current) return true;
  return (
    Math.abs(current.left - next.left) > tolerance ||
    Math.abs(current.top - next.top) > tolerance ||
    Math.abs(current.width - next.width) > tolerance ||
    Math.abs(current.height - next.height) > tolerance
  );
}
