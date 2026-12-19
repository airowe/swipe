import { useSyncExternalStore } from 'react';
import { theme, type Theme } from './theme';

let preview: Theme | null = null;
const listeners = new Set<() => void>();

export function setPreviewTheme(next: Theme | null): void {
  preview = next;
  for (const listener of listeners) listener();
}

export function getTheme(): Theme {
  return preview ?? theme;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme);
}

export function applyThemeExports(exports: Record<string, unknown> | null): void {
  if (!exports) {
    setPreviewTheme(null);
    return;
  }
  const candidate =
    typeof exports.theme === 'object' && exports.theme !== null
      ? (exports.theme as Theme)
      : typeof exports.default === 'object' && exports.default !== null
        ? (exports.default as Theme)
        : null;
  setPreviewTheme(candidate);
}
