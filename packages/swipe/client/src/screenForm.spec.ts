import { describe, expect, it } from 'bun:test';
import type { OpenUiSearchEntry } from './openUiClient';
import type { OpenUiSelection } from './openUiPanel';
import {
  SCREEN_OPENUI_TOGGLE,
  initialScreenForm,
  isExpoRouterLayout,
  screenFormReducer,
  screenNoteOpen,
  screenOpenUiPayload,
  type ScreenFormAction,
  type ScreenFormState,
} from './screenForm';
import type { SwipeMeta } from './types';

const layoutAt = (relativeFile: string): SwipeMeta => ({
  id: 'layout',
  file: `/project/${relativeFile}`,
  relativeFile,
  name: 'RootLayout',
  signature: '',
  imports: [],
});

const ROUTER_LAYOUTS = ['app/_layout.tsx', 'src/app/_layout.tsx', 'app/_layout.js', '_layout.jsx'];
const NAVIGATION_LAYOUTS = ['App.tsx', 'src/RootLayout.tsx', 'app/layout.tsx', 'src/navigation/_layouts.tsx'];

describe('isExpoRouterLayout', () => {
  it.each(ROUTER_LAYOUTS)('treats %s as an Expo Router layout', (file) => {
    expect(isExpoRouterLayout(layoutAt(file))).toBe(true);
  });

  it.each(NAVIGATION_LAYOUTS)('treats %s as a React Navigation layout', (file) => {
    expect(isExpoRouterLayout(layoutAt(file))).toBe(false);
  });

  it('assumes Expo Router before the layout is known', () => {
    expect(isExpoRouterLayout(null)).toBe(true);
  });
});

describe('screenNoteOpen', () => {
  it.each(ROUTER_LAYOUTS)('hides the note by default for %s', (file) => {
    expect(screenNoteOpen(layoutAt(file), null)).toBe(false);
  });

  it.each(NAVIGATION_LAYOUTS)('shows the note by default for %s', (file) => {
    expect(screenNoteOpen(layoutAt(file), null)).toBe(true);
  });

  it('hides the note by default before the layout is known', () => {
    expect(screenNoteOpen(null, null)).toBe(false);
  });

  it.each([
    ['app/_layout.tsx', true],
    ['app/_layout.tsx', false],
    ['App.tsx', true],
    ['App.tsx', false],
  ] as const)('with the layout at %s, follows the Options toggle when it is %p', (file, toggled) => {
    expect(screenNoteOpen(layoutAt(file), toggled)).toBe(toggled);
  });
});

const ENTRY: OpenUiSearchEntry = {
  id: '119',
  title: 'Drag Plus Into List Create Row',
  app: 'Things 3',
  category: 'Gestures',
  tags: ['drag', 'list'],
  description: 'Dragging the plus button into a list creates a row.',
};
const ENTRY_PROMPT = 'Drag Plus Into List Create Row: Dragging the plus button into a list creates a row.';
const ENTRY_SELECTION: OpenUiSelection = { source: 'openUi', id: ENTRY.id, title: ENTRY.title, app: ENTRY.app };
const OTHER: OpenUiSearchEntry = {
  id: '007',
  title: 'Swipe To Archive',
  app: 'Mail',
  category: null,
  tags: [],
  description: 'Swiping a message archives it.',
};
const OTHER_PROMPT = 'Swipe To Archive: Swiping a message archives it.';
const OTHER_SELECTION: OpenUiSelection = { source: 'openUi', id: OTHER.id, title: OTHER.title, app: OTHER.app };
const TYPED_PROMPT = 'a weekly summary of habit streaks';

function apply(state: ScreenFormState, ...actions: ScreenFormAction[]): ScreenFormState {
  return actions.reduce(screenFormReducer, state);
}

describe('SCREEN_OPENUI_TOGGLE', () => {
  it('uses the Open UI icon, label and the screen test ID', () => {
    expect(SCREEN_OPENUI_TOGGLE).toEqual({ icon: 'openui', label: 'Open UI', testID: 'screen-openui-toggle' });
  });
});

describe('screenFormReducer', () => {
  it('starts with an empty description and no selection', () => {
    expect(initialScreenForm).toEqual({ prompt: '', autoPrompt: null, selection: null });
  });

  it('fills an empty description from the picked entry', () => {
    expect(apply(initialScreenForm, { type: 'chooseOpenUi', entry: ENTRY })).toEqual({
      prompt: ENTRY_PROMPT,
      autoPrompt: ENTRY_PROMPT,
      selection: ENTRY_SELECTION,
    });
  });

  it('never overwrites a typed description', () => {
    const state = apply(
      initialScreenForm,
      { type: 'editPrompt', value: TYPED_PROMPT },
      { type: 'chooseOpenUi', entry: ENTRY },
    );
    expect(state).toEqual({ prompt: TYPED_PROMPT, autoPrompt: null, selection: ENTRY_SELECTION });
  });

  it('treats a blank typed description as empty', () => {
    const state = apply(initialScreenForm, { type: 'editPrompt', value: '  \n' }, { type: 'chooseOpenUi', entry: ENTRY });
    expect(state.prompt).toBe(ENTRY_PROMPT);
  });

  it('replaces an auto-filled description when another entry is picked', () => {
    const state = apply(initialScreenForm, { type: 'chooseOpenUi', entry: ENTRY }, { type: 'chooseOpenUi', entry: OTHER });
    expect(state).toEqual({ prompt: OTHER_PROMPT, autoPrompt: OTHER_PROMPT, selection: OTHER_SELECTION });
  });

  it('keeps a description edited after the auto-fill when another entry is picked', () => {
    const edited = `${ENTRY_PROMPT} with a header`;
    const state = apply(
      initialScreenForm,
      { type: 'chooseOpenUi', entry: ENTRY },
      { type: 'editPrompt', value: edited },
      { type: 'chooseOpenUi', entry: OTHER },
    );
    expect(state).toEqual({ prompt: edited, autoPrompt: null, selection: OTHER_SELECTION });
  });

  it('removing the chip clears an untouched auto-filled description', () => {
    const state = apply(initialScreenForm, { type: 'chooseOpenUi', entry: ENTRY }, { type: 'clearSelection' });
    expect(state).toEqual(initialScreenForm);
  });

  it('removing the chip keeps a typed description', () => {
    const state = apply(
      initialScreenForm,
      { type: 'editPrompt', value: TYPED_PROMPT },
      { type: 'chooseOpenUi', entry: ENTRY },
      { type: 'clearSelection' },
    );
    expect(state).toEqual({ prompt: TYPED_PROMPT, autoPrompt: null, selection: null });
  });
});

describe('screenOpenUiPayload', () => {
  it('sends only the Open UI id', () => {
    expect(screenOpenUiPayload(ENTRY_SELECTION)).toEqual({ openUi: { id: ENTRY.id } });
  });

  it('is empty without a selection', () => {
    expect(screenOpenUiPayload(null)).toEqual({});
  });
});
