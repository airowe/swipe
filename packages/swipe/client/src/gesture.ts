export type Point = { x: number; y: number };

const TAP_SLOP = 12;

export function isTap(start: Point, end: Point): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= TAP_SLOP;
}
