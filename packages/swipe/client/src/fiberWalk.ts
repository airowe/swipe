import type { SwipeMeta } from './types';

export type FiberLike = {
  type?: unknown;
  elementType?: unknown;
  return?: FiberLike | null;
};

function readMeta(value: unknown): SwipeMeta | null {
  if ((typeof value !== 'function' && typeof value !== 'object') || value === null) {
    return null;
  }
  const candidate = (value as { __swipeMeta?: unknown }).__swipeMeta;
  if (candidate && typeof candidate === 'object' && 'id' in candidate) {
    return candidate as SwipeMeta;
  }
  return null;
}

export function findNearestSwipeMeta(start: FiberLike | null | undefined): SwipeMeta | null {
  const visited = new Set<FiberLike>();
  let current: FiberLike | null | undefined = start;
  while (current && !visited.has(current)) {
    visited.add(current);
    const meta = readMeta(current.type) ?? readMeta(current.elementType);
    if (meta) return meta;
    current = current.return;
  }
  return null;
}
