import { useEffect, useSyncExternalStore } from 'react';

let openSheets = 0;
const listeners = new Set<() => void>();

function changeOpenSheets(change: 1 | -1): void {
  openSheets += change;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Props for a sheet's root view. VoiceOver stays inside a modal view by itself; TalkBack has no such
// prop, so an open sheet also marks everything behind it, see useBehindSheet.
export function useModalSheet(open: boolean): { accessibilityViewIsModal: boolean } {
  useEffect(() => {
    if (!open) return undefined;
    changeOpenSheets(1);
    return () => changeOpenSheets(-1);
  }, [open]);
  return { accessibilityViewIsModal: open };
}

const isSheetOpen = () => openSheets > 0;

// Props for the views a sheet can cover.
export function useBehindSheet(): { importantForAccessibility: 'auto' | 'no-hide-descendants' } {
  const covered = useSyncExternalStore(subscribe, isSheetOpen, isSheetOpen);
  return { importantForAccessibility: covered ? 'no-hide-descendants' : 'auto' };
}
