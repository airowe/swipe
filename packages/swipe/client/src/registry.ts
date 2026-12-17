import type { SwipeImpl, SwipeMeta } from './types';

export type SwipeEntry = {
  meta: SwipeMeta;
  original: SwipeImpl;
  current: SwipeImpl;
  currentSignature: string;
};

const entries = new Map<string, SwipeEntry>();
const listeners = new Set<() => void>();
const lastProps = new Map<string, Record<string, unknown>>();

export function recordProps(id: string, props: Record<string, unknown>): void {
  lastProps.set(id, props);
}

export function getLastProps(id: string): Record<string, unknown> | undefined {
  return lastProps.get(id);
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
  const existing = entries.get(meta.id);
  if (existing) {
    existing.meta = meta;
    existing.original = impl;
    existing.current = impl;
    existing.currentSignature = meta.signature;
  } else {
    entries.set(meta.id, {
      meta,
      original: impl,
      current: impl,
      currentSignature: meta.signature,
    });
  }
  notify();
}

export function swapComponent(id: string, impl: SwipeImpl, signature?: string): void {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Swipe: unknown component ${id}`);
  const target = resolveSwapTarget(impl);
  const nextSignature = signature ?? target.signature ?? '';
  entry.current = target.impl;
  entry.currentSignature = nextSignature;
  notify();
}

export function resetComponent(id: string): void {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Swipe: unknown component ${id}`);
  entry.current = entry.original;
  entry.currentSignature = entry.meta.signature;
  notify();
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

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
