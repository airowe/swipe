import type { SwipeMeta } from './types';

export type FiberLike = {
  type?: unknown;
  elementType?: unknown;
  return?: FiberLike | null;
  child?: FiberLike | null;
  sibling?: FiberLike | null;
  stateNode?: unknown;
  memoizedProps?: unknown;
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

export function findSwipeFiber(start: FiberLike | null | undefined): FiberLike | null {
  const visited = new Set<FiberLike>();
  let current: FiberLike | null | undefined = start;
  while (current && !visited.has(current)) {
    visited.add(current);
    if (readMeta(current.type) ?? readMeta(current.elementType)) return current;
    current = current.return;
  }
  return null;
}

export function findNearestSwipeMeta(start: FiberLike | null | undefined): SwipeMeta | null {
  const fiber = findSwipeFiber(start);
  if (!fiber) return null;
  return readMeta(fiber.type) ?? readMeta(fiber.elementType);
}

export function findSwipeRootHost(start: FiberLike | null | undefined): FiberLike | null {
  const wrapper = findSwipeFiber(start);
  if (!wrapper) return null;
  const visited = new Set<FiberLike>();
  const stack: FiberLike[] = [];
  if (wrapper.child) stack.push(wrapper.child);
  while (stack.length > 0) {
    const node = stack.pop() as FiberLike;
    if (visited.has(node)) continue;
    visited.add(node);
    if (typeof node.type === 'string') return node;
    if (node.sibling) stack.push(node.sibling);
    if (node.child) stack.push(node.child);
  }
  return null;
}

export function countSwipeInstances(start: FiberLike | null | undefined, id: string): number {
  if (!start) return 0;
  const visited = new Set<FiberLike>();
  let root: FiberLike | null | undefined = start;
  while (root.return && !visited.has(root)) {
    visited.add(root);
    root = root.return;
  }
  if (!root) return 0;
  let count = 0;
  const seen = new Set<FiberLike>();
  const stack: FiberLike[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as FiberLike;
    if (seen.has(node)) continue;
    seen.add(node);
    const meta = readMeta(node.type) ?? readMeta(node.elementType);
    if (meta && meta.id === id) count += 1;
    if (node.child) stack.push(node.child);
    if (node.sibling) stack.push(node.sibling);
  }
  return count;
}
