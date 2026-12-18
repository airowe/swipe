export const SHEET_MAX_SCREEN_FRACTION = 0.55;
export const SHEET_COLLAPSED_HEIGHT = 48;

export function maxSheetHeight(windowHeight: number): number {
  return Math.round(windowHeight * SHEET_MAX_SCREEN_FRACTION);
}

export function sheetExpandedHeight(
  contentHeight: number,
  cap: number,
  collapsedHeight = SHEET_COLLAPSED_HEIGHT,
): number {
  return Math.max(collapsedHeight, Math.min(contentHeight, cap));
}

export function dragSheetHeight(
  startHeight: number,
  dy: number,
  expandedHeight: number,
  collapsedHeight = SHEET_COLLAPSED_HEIGHT,
): number {
  return Math.min(expandedHeight, Math.max(collapsedHeight, startHeight - dy));
}

export function settleSheetHeight(
  startHeight: number,
  dy: number,
  velocity: number,
  expandedHeight: number,
  collapsedHeight = SHEET_COLLAPSED_HEIGHT,
): number {
  if (velocity <= -0.3) return expandedHeight;
  if (velocity >= 0.3) return collapsedHeight;
  const height = dragSheetHeight(startHeight, dy, expandedHeight, collapsedHeight);
  return height > (expandedHeight + collapsedHeight) / 2 ? expandedHeight : collapsedHeight;
}
