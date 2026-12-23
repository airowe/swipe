import type { IconName } from './Icon';
import type { OpenUiSearchEntry } from './openUiClient';
import { openUiDescription, shouldAutofillDescription, type OpenUiSelection } from './openUiPanel';
import type { SwipeMeta } from './types';

// Matches the layout check behind screenKeepNote: an Expo Router root layout is
// a _layout file; anything else is a React Navigation root.
const EXPO_ROUTER_LAYOUT = /(^|\/)_layout\.[jt]sx?$/;

export function isExpoRouterLayout(layoutMeta: SwipeMeta | null): boolean {
  return layoutMeta === null || EXPO_ROUTER_LAYOUT.test(layoutMeta.relativeFile);
}

// The keep note stays behind the Options toggle unless Keep will do something
// other than write an Expo Router route; an explicit toggle always wins.
export function screenNoteOpen(layoutMeta: SwipeMeta | null, toggled: boolean | null): boolean {
  return toggled ?? !isExpoRouterLayout(layoutMeta);
}

export const SCREEN_OPENUI_TOGGLE: { icon: IconName; label: string; testID: string } = {
  icon: 'openui',
  label: 'Open UI',
  testID: 'screen-openui-toggle',
};

// autoPrompt is the description an Open UI pick filled in, so a later pick or
// removing the chip can replace it without touching anything the user typed.
export type ScreenFormState = { prompt: string; autoPrompt: string | null; selection: OpenUiSelection | null };

export type ScreenFormAction =
  | { type: 'editPrompt'; value: string }
  | { type: 'chooseOpenUi'; entry: OpenUiSearchEntry }
  | { type: 'clearSelection' };

export const initialScreenForm: ScreenFormState = { prompt: '', autoPrompt: null, selection: null };

function chooseOpenUi(state: ScreenFormState, entry: OpenUiSearchEntry): ScreenFormState {
  const fill = shouldAutofillDescription(state.prompt, state.autoPrompt);
  const description = openUiDescription(entry);
  return {
    prompt: fill ? description : state.prompt,
    autoPrompt: fill ? description : null,
    selection: { source: 'openUi', id: entry.id, title: entry.title, app: entry.app },
  };
}

function clearSelection(state: ScreenFormState): ScreenFormState {
  const reset = state.autoPrompt !== null && state.prompt === state.autoPrompt;
  return { prompt: reset ? '' : state.prompt, autoPrompt: null, selection: null };
}

export function screenFormReducer(state: ScreenFormState, action: ScreenFormAction): ScreenFormState {
  switch (action.type) {
    case 'editPrompt':
      return { ...state, prompt: action.value };
    case 'chooseOpenUi':
      return chooseOpenUi(state, action.entry);
    case 'clearSelection':
      return clearSelection(state);
  }
}

export function screenOpenUiPayload(selection: OpenUiSelection | null): { openUi?: { id: string } } {
  return selection ? { openUi: { id: selection.id } } : {};
}
