import type { SwipeImpl, SwipeMeta } from './types';

// What a wrapped component renders. Replaced, never mutated, so it can be
// compared by identity.
export type SwipeView = {
  impl: SwipeImpl;
  signature: string;
};

export type SwipeEntry = {
  meta: SwipeMeta;
  original: SwipeImpl;
  current: SwipeImpl;
  currentSignature: string;
};

const entries = new Map<string, SwipeEntry>();
const views = new Map<string, SwipeView>();
const listeners = new Set<() => void>();
const lastProps = new Map<string, Record<string, unknown>>();

export function recordProps(id: string, props: Record<string, unknown>): void {
  lastProps.set(id, props);
}

export function getLastProps(id: string): Record<string, unknown> | undefined {
  return lastProps.get(id);
}

function show(entry: SwipeEntry, impl: SwipeImpl, signature: string): void {
  entry.current = impl;
  entry.currentSignature = signature;
  const view = views.get(entry.meta.id);
  if (view?.impl !== impl || view.signature !== signature) {
    views.set(entry.meta.id, { impl, signature });
  }
  notify();
}

function notify(): void {
  for (const listener of listeners) listener();
}

function signatureForImpl(impl: SwipeImpl): string | undefined {
  for (const entry of entries.values()) {
    if (entry.original === impl || entry.current === impl) return entry.meta.signature;
  }
  return undefined;
}

function resolveSwapTarget(impl: SwipeImpl): { impl: SwipeImpl; signature?: string } {
  const meta = (impl as { __swipeMeta?: SwipeMeta }).__swipeMeta;
  if (meta) {
    const entry = entries.get(meta.id);
    return { impl: entry?.original ?? impl, signature: meta.signature };
  }
  return { impl, signature: signatureForImpl(impl) };
}

export function registerComponent(meta: SwipeMeta, impl: SwipeImpl): void {
  const entry = entries.get(meta.id) ?? {
    meta,
    original: impl,
    current: impl,
    currentSignature: meta.signature,
  };
  entry.meta = meta;
  entry.original = impl;
  entries.set(meta.id, entry);
  show(entry, impl, meta.signature);
}

export function swapComponent(id: string, impl: SwipeImpl, signature?: string): void {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Swipe: unknown component ${id}`);
  const target = resolveSwapTarget(impl);
  show(entry, target.impl, signature ?? target.signature ?? '');
}

export function resetComponent(id: string): void {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Swipe: unknown component ${id}`);
  show(entry, entry.original, entry.meta.signature);
}

export function getComponent(id: string): SwipeEntry | undefined {
  return entries.get(id);
}

export function getComponentList(): SwipeEntry[] {
  return Array.from(entries.values());
}

export function getCurrentImpl(id: string): SwipeImpl | undefined {
  return entries.get(id)?.current;
}

export function getCurrentSignature(id: string): string | undefined {
  return entries.get(id)?.currentSignature;
}

export function getCurrentView(id: string): SwipeView | undefined {
  return views.get(id);
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
