export const RESIZE_DIRS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;

export type ResizeDir = (typeof RESIZE_DIRS)[number];

export const RESIZE_LABELS: Record<ResizeDir, string> = {
  nw: 'top left corner',
  n: 'top edge',
  ne: 'top right corner',
  e: 'right edge',
  se: 'bottom right corner',
  s: 'bottom edge',
  sw: 'bottom left corner',
  w: 'left edge',
};

export type ResizeFrame = { left: number; top: number; width: number; height: number };

export function resizeHandlePoint(dir: ResizeDir, frame: ResizeFrame): { x: number; y: number } {
  const midX = frame.left + frame.width / 2;
  const midY = frame.top + frame.height / 2;
  const right = frame.left + frame.width;
  const bottom = frame.top + frame.height;
  switch (dir) {
    case 'nw':
      return { x: frame.left, y: frame.top };
    case 'n':
      return { x: midX, y: frame.top };
    case 'ne':
      return { x: right, y: frame.top };
    case 'e':
      return { x: right, y: midY };
    case 'se':
      return { x: right, y: bottom };
    case 's':
      return { x: midX, y: bottom };
    case 'sw':
      return { x: frame.left, y: bottom };
    case 'w':
      return { x: frame.left, y: midY };
  }
}

export type ResizeDragInput = {
  startWidth: number;
  startHeight: number;
  minWidth: number;
  minHeight: number;
  dir: ResizeDir;
  dx: number;
  dy: number;
};

export function resizeFromDrag(input: ResizeDragInput): { width: number; height: number } {
  const { startWidth, startHeight, minWidth, minHeight, dir, dx, dy } = input;
  const clamp = (size: number, min: number) => Math.max(min, Math.round(size));
  let width = startWidth;
  let height = startHeight;
  if (dir.includes('e')) width = clamp(startWidth + dx, minWidth);
  if (dir.includes('w')) width = clamp(startWidth - dx, minWidth);
  if (dir.includes('s')) height = clamp(startHeight + dy, minHeight);
  if (dir.includes('n')) height = clamp(startHeight - dy, minHeight);
  return { width, height };
}
