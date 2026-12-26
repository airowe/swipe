import type { FiberLike } from './fiberWalk';
import { usagePlaceOf } from './usage';

export type ScrollBounds = {
  frameTop: number;
  frameBottom: number;
  visibleTop: number;
  visibleBottom: number;
};

export function scrollAdjustment(bounds: ScrollBounds): number {
  const { frameTop, frameBottom, visibleTop, visibleBottom } = bounds;
  if (frameTop < visibleTop) return frameTop - visibleTop;
  // Never so far that the top of the frame leaves the visible area.
  if (frameBottom > visibleBottom) return Math.min(frameBottom - visibleBottom, frameTop - visibleTop);
  return 0;
}

type ScrollableInstance = {
  props?: { horizontal?: boolean | null };
  scrollTo?: (options: { x?: number; y: number; animated?: boolean }) => void;
  getInnerViewNode?: () => number | null;
  getInnerViewRef?: () => { __nativeTag?: number } | null;
  getNativeScrollRef?: () => { __nativeTag?: number; nativeTag?: number } | null;
  getScrollableNode?: () => number | null;
};

type FiberNode = FiberLike & {
  stateNode?: unknown;
  child?: FiberNode | null;
  sibling?: FiberNode | null;
  tag?: number;
};

type Rect = { x: number; y: number; width: number; height: number };

function isVerticalScroll(value: unknown): value is ScrollableInstance {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as ScrollableInstance).scrollTo === 'function' &&
    (value as ScrollableInstance).props?.horizontal !== true
  );
}

function hostTag(stateNode: unknown): number | null {
  const sn = stateNode as
    | { canonical?: { publicInstance?: { __nativeTag?: number }; nativeTag?: number }; __nativeTag?: number }
    | null;
  const tag = sn?.canonical?.publicInstance?.__nativeTag ?? sn?.canonical?.nativeTag ?? sn?.__nativeTag;
  return typeof tag === 'number' ? tag : null;
}

function findHostTag(start: FiberNode): number | null {
  const stack: FiberNode[] = [];
  if (start.child) stack.push(start.child);
  const visited = new Set<FiberNode>();
  while (stack.length > 0) {
    const node = stack.pop() as FiberNode;
    if (visited.has(node)) continue;
    visited.add(node);
    const tag = hostTag(node.stateNode);
    if (tag !== null) return tag;
    if (node.sibling) stack.push(node.sibling);
    if (node.child) stack.push(node.child);
  }
  return null;
}

function uiManager(): typeof import('react-native').UIManager {
  return (require('react-native') as typeof import('react-native')).UIManager;
}

function reducesMotion(): Promise<boolean> {
  const { AccessibilityInfo } = require('react-native') as typeof import('react-native');
  return AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
}

// Relative to the app's root view, like touches and the overlay. measureInWindow
// leaves out the status bar on Android, even in apps that draw behind it.
function measureOnPage(tag: number): Promise<Rect | null> {
  return new Promise((resolve) => {
    uiManager().measure(tag, (_x, _y, width, height, pageX, pageY) => resolve({ x: pageX, y: pageY, width, height }));
  });
}

function measureInContent(tag: number, ancestorTag: number): Promise<Rect | null> {
  return new Promise((resolve) => {
    uiManager().measureLayout(
      tag,
      ancestorTag,
      () => resolve(null),
      (x, y, width, height) => resolve({ x, y, width, height }),
    );
  });
}

type ResolvedScroll = {
  scroll: ScrollableInstance;
  tag: number;
  innerTag: number;
  scrollTag: number;
};

function resolveScroll(fiber: FiberLike | null | undefined): ResolvedScroll | null {
  if (!fiber) return null;
  let anchor: FiberNode | null = null;
  let scroll: ScrollableInstance | null = null;
  const visited = new Set<FiberLike>();
  let current: FiberNode | null | undefined = fiber as FiberNode;
  while (current && !visited.has(current)) {
    visited.add(current);
    if (!anchor && readMeta(current)) anchor = current;
    if (!scroll && isVerticalScroll(current.stateNode)) scroll = current.stateNode;
    current = current.return as FiberNode | null | undefined;
  }
  if (!scroll) return null;
  const tag = findHostTag(anchor ?? (fiber as FiberNode));
  const innerTag = scroll.getInnerViewNode?.() ?? scroll.getInnerViewRef?.()?.__nativeTag ?? null;
  const nativeScroll = scroll.getNativeScrollRef?.();
  const scrollTag = nativeScroll?.__nativeTag ?? nativeScroll?.nativeTag ?? scroll.getScrollableNode?.() ?? null;
  if (tag === null || typeof innerTag !== 'number' || typeof scrollTag !== 'number') return null;
  return { scroll, tag, innerTag, scrollTag };
}

export type ScrollIntoViewOptions = {
  visibleTop: number;
  visibleBottom: number;
};

export async function scrollIntoView(
  fiber: FiberLike | null | undefined,
  options: ScrollIntoViewOptions,
): Promise<boolean> {
  const resolved = resolveScroll(fiber);
  if (!resolved) return false;
  const { scroll, tag, innerTag, scrollTag } = resolved;
  const [content, frame, viewport, reduceMotion] = await Promise.all([
    measureInContent(tag, innerTag),
    measureOnPage(tag),
    measureOnPage(scrollTag),
    reducesMotion(),
  ]);
  if (!content || !frame || !viewport) return false;
  const currentOffset = content.y - (frame.y - viewport.y);
  const delta = scrollAdjustment({
    frameTop: frame.y,
    frameBottom: frame.y + frame.height,
    visibleTop: Math.max(options.visibleTop, viewport.y),
    visibleBottom: options.visibleBottom,
  });
  if (Math.abs(delta) < 2) return false;
  scroll.scrollTo?.({ x: 0, y: Math.max(0, currentOffset + delta), animated: !reduceMotion });
  return true;
}

export function dragScrollTarget(startOffset: number, startPageY: number, currentPageY: number): number {
  return Math.max(0, startOffset + (startPageY - currentPageY));
}

export type DragScroll = {
  moveTo: (pageY: number) => void;
};

export async function createDragScroll(
  fiber: FiberLike | null | undefined,
  startPageY: number,
): Promise<DragScroll | null> {
  const resolved = resolveScroll(fiber);
  if (!resolved) return null;
  const { scroll, tag, innerTag, scrollTag } = resolved;
  const [content, frame, viewport] = await Promise.all([
    measureInContent(tag, innerTag),
    measureOnPage(tag),
    measureOnPage(scrollTag),
  ]);
  if (!content || !frame || !viewport) return null;
  const startOffset = content.y - (frame.y - viewport.y);
  return {
    moveTo: (pageY: number) => {
      scroll.scrollTo?.({
        x: 0,
        y: dragScrollTarget(startOffset, startPageY, pageY),
        animated: false,
      });
    },
  };
}

export async function measureFiber(
  fiber: FiberLike | null | undefined,
): Promise<Rect | null> {
  if (!fiber) return null;
  let anchor: FiberNode | null = null;
  let current: FiberNode | null | undefined = fiber as FiberNode;
  const visited = new Set<FiberLike>();
  while (current && !visited.has(current)) {
    visited.add(current);
    if (readMeta(current)) {
      anchor = current;
      break;
    }
    current = current.return as FiberNode | null | undefined;
  }
  const tag = findHostTag(anchor ?? (fiber as FiberNode));
  if (tag === null) return null;
  return measureOnPage(tag);
}

function readMeta(fiber: FiberNode): unknown {
  for (const candidate of [fiber.type, fiber.elementType]) {
    if (
      (typeof candidate === 'function' || typeof candidate === 'object') &&
      candidate !== null &&
      '__swipeMeta' in candidate
    ) {
      return (candidate as { __swipeMeta?: unknown }).__swipeMeta;
    }
  }
  return null;
}

function hostTagsForInstances(start: FiberLike, id: string): Array<{ tag: number; node: FiberNode }> {
  const visited = new Set<FiberLike>();
  let root: FiberLike | null | undefined = start;
  while (root.return && !visited.has(root)) {
    visited.add(root);
    root = root.return;
  }
  if (!root) return [];
  const found: Array<{ tag: number; node: FiberNode }> = [];
  const seen = new Set<FiberLike>();
  const stack: FiberLike[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as FiberNode;
    if (seen.has(node)) continue;
    seen.add(node);
    const meta = readMeta(node) as { id?: string } | null;
    if (meta && meta.id === id) {
      const tag = findHostTag(node);
      if (tag !== null) found.push({ tag, node });
    }
    if (node.child) stack.push(node.child);
    if (node.sibling) stack.push(node.sibling);
  }
  return found;
}

function findInstanceFiber(start: FiberLike, id: string): FiberNode | null {
  let current: FiberNode | null | undefined = start as FiberNode;
  const visited = new Set<FiberLike>();
  while (current && !visited.has(current)) {
    visited.add(current);
    const meta = readMeta(current) as { id?: string } | null;
    if (meta && meta.id === id) return current;
    current = current.return as FiberNode | null | undefined;
  }
  return null;
}

export type InstanceFrame = Rect & { usage?: string };

export async function measureOtherInstanceFrames(
  start: FiberLike | null | undefined,
  id: string,
): Promise<InstanceFrame[]> {
  if (!start) return [];
  const instanceFiber = findInstanceFiber(start, id);
  if (!instanceFiber) return [];
  const selectedHost = findHostTag(instanceFiber);
  const instances = hostTagsForInstances(start, id);
  const others = instances.filter((instance) => instance.tag !== selectedHost);
  const frames = await Promise.all(
    others.map(async ({ tag, node }): Promise<InstanceFrame | null> => {
      const usage = usagePlaceOf(node);
      const rect = await measureOnPage(tag);
      return rect && (usage ? { ...rect, usage } : rect);
    }),
  );
  return frames.filter((frame) => frame !== null);
}
