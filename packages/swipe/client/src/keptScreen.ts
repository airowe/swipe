import { useSyncExternalStore } from 'react';
import type { KeptVersion } from './previewState';
import type { KeepResult } from './redesignClient';
import type { SwipeMeta } from './types';

// New screen's Keep writes a route file, and Expo Router answers a new file in
// app/ by rebuilding its route tree, which remounts the root layout and the
// SwipeProvider inside it. Component state does not survive that; module state
// does. So the kept result lives here, not in the panel, until the user closes
// the kept card or opens the new route.
export type KeptScreen = {
  route: string;
  layoutMeta: SwipeMeta | null;
  result: KeptVersion;
};

export type KeptScreenStore = {
  get(): KeptScreen | null;
  record(next: KeptScreen): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
};

export function createKeptScreenStore(): KeptScreenStore {
  let current: KeptScreen | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: () => current,
    record(next) {
      current = next;
      notify();
    },
    clear() {
      if (current === null) return;
      current = null;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function keptScreenFrom(input: {
  route: string;
  layoutMeta: SwipeMeta | null;
  result: KeepResult;
}): KeptScreen {
  const { result } = input;
  return {
    route: input.route,
    layoutMeta: input.layoutMeta,
    result: {
      file: result.file,
      ...(result.files ? { files: result.files } : {}),
      diff: result.diff,
      ...(result.pullRequest ? { pullRequest: result.pullRequest } : {}),
      ...(result.link ? { link: result.link } : {}),
    },
  };
}

export const keptScreenStore: KeptScreenStore = createKeptScreenStore();

export function useKeptScreen(store: KeptScreenStore = keptScreenStore): KeptScreen | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
