export type ChildBand = { top: number; bottom: number };

export function evenChildBands(frameTop: number, frameHeight: number, count: number): ChildBand[] {
  if (count <= 0) return [];
  const step = frameHeight / count;
  return Array.from({ length: count }, (_, index) => ({
    top: frameTop + index * step,
    bottom: frameTop + (index + 1) * step,
  }));
}

export function childIndexAt(y: number, bands: readonly ChildBand[]): number {
  if (bands.length === 0) return 0;
  for (let index = 0; index < bands.length; index += 1) {
    if (y < bands[index].bottom) return index;
  }
  return bands.length - 1;
}

export function reorderTargetIndex(
  from: number,
  pointerY: number,
  bands: readonly ChildBand[],
): number {
  if (bands.length === 0) return from;
  return childIndexAt(pointerY, bands);
}

export function insertionLineY(
  from: number,
  target: number,
  bands: readonly ChildBand[],
): number | null {
  if (from === target || bands.length === 0) return null;
  const band = bands[Math.min(bands.length - 1, Math.max(0, target))];
  return target < from ? band.top : band.bottom;
}
