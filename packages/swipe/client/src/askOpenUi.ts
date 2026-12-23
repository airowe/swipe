import type { OpenUiSearchEntry } from './openUiClient';
import { openUiChipLabel, type OpenUiSelection } from './openUiPanel';

export type AskOpenUiAction = { type: 'choose'; entry: OpenUiSearchEntry } | { type: 'remove' };

export function askOpenUiReducer(_state: OpenUiSelection | null, action: AskOpenUiAction): OpenUiSelection | null {
  switch (action.type) {
    case 'choose':
      return { source: 'openUi', id: action.entry.id, title: action.entry.title, app: action.entry.app };
    case 'remove':
      return null;
  }
}

export function askOpenUiChip(selection: OpenUiSelection | null): string | null {
  return selection ? openUiChipLabel(selection) : null;
}

// Only the id is sent; the server resolves the snippet and its poster itself.
export function askOpenUiPayload(selection: OpenUiSelection | null): { openUi?: { id: string } } {
  return selection ? { openUi: { id: selection.id } } : {};
}
