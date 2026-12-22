import { describe, expect, it } from 'bun:test';
import { MAX_COMPONENT_NAME_CHARS } from './openUiClient';
import type { OpenUiSearchEntry } from './openUiClient';
import {
  DEFAULT_COMPONENT_NAME,
  MAX_AUTO_DESCRIPTION_CHARS,
  MAX_OPENUI_RESULTS,
  MAX_TAGS_SHOWN,
  initialInsertForm,
  insertFormReducer,
  openUiChipLabel,
  openUiDescription,
  openUiMoreHint,
  openUiPayload,
  openUiSearchInput,
  openUiTagsText,
  shouldAutofillDescription,
  shouldAutofillName,
  type InsertFormState,
} from './openUiPanel';

const ENTRY: OpenUiSearchEntry = {
  id: '119',
  title: 'Drag Plus Into List Create Row',
  app: 'Things 3',
  category: 'Gestures',
  tags: ['drag', 'list'],
  description: 'Dragging the plus button into a list creates a row.',
};
const ENTRY_NAME = 'DragPlusIntoListCreateRow';
const ENTRY_DESCRIPTION = 'Drag Plus Into List Create Row: Dragging the plus button into a list creates a row.';

const OTHER: OpenUiSearchEntry = {
  id: '7',
  title: 'Swipe To Archive',
  app: 'Mail',
  category: null,
  tags: [],
  description: 'Swiping a message archives it.',
};
const OTHER_NAME = 'SwipeToArchive';
const OTHER_DESCRIPTION = 'Swipe To Archive: Swiping a message archives it.';

const TYPED_NAME = 'PromoBanner';
const TYPED_DESCRIPTION = 'a small promo banner';

function apply(state: InsertFormState, ...actions: Parameters<typeof insertFormReducer>[1][]): InsertFormState {
  return actions.reduce(insertFormReducer, state);
}

describe('shouldAutofillName', () => {
  const cases: Array<{ label: string; current: string; autoName: string | null; expected: boolean }> = [
    { label: 'default name', current: DEFAULT_COMPONENT_NAME, autoName: null, expected: true },
    { label: 'padded default name', current: `  ${DEFAULT_COMPONENT_NAME} `, autoName: null, expected: true },
    { label: 'empty', current: '', autoName: null, expected: true },
    { label: 'blank', current: '   ', autoName: null, expected: true },
    { label: 'previously auto-filled', current: ENTRY_NAME, autoName: ENTRY_NAME, expected: true },
    { label: 'typed over an auto-filled name', current: TYPED_NAME, autoName: ENTRY_NAME, expected: false },
    { label: 'typed with no auto-fill', current: TYPED_NAME, autoName: null, expected: false },
    { label: 'auto-fill name edited by one letter', current: `${ENTRY_NAME}s`, autoName: ENTRY_NAME, expected: false },
  ];
  for (const { label, current, autoName, expected } of cases) {
    it(`${label} -> ${expected}`, () => {
      expect(shouldAutofillName(current, autoName)).toBe(expected);
    });
  }
});

describe('shouldAutofillDescription', () => {
  const cases: Array<{ label: string; current: string; auto: string | null; expected: boolean }> = [
    { label: 'empty', current: '', auto: null, expected: true },
    { label: 'blank', current: '  \n ', auto: null, expected: true },
    { label: 'previously auto-filled', current: ENTRY_DESCRIPTION, auto: ENTRY_DESCRIPTION, expected: true },
    { label: 'typed over an auto-filled description', current: TYPED_DESCRIPTION, auto: ENTRY_DESCRIPTION, expected: false },
    { label: 'typed with no auto-fill', current: TYPED_DESCRIPTION, auto: null, expected: false },
    { label: 'auto-filled then extended', current: `${ENTRY_DESCRIPTION} More.`, auto: ENTRY_DESCRIPTION, expected: false },
  ];
  for (const { label, current, auto, expected } of cases) {
    it(`${label} -> ${expected}`, () => {
      expect(shouldAutofillDescription(current, auto)).toBe(expected);
    });
  }
});

describe('openUiDescription', () => {
  it('joins the title and description', () => {
    expect(openUiDescription(ENTRY)).toBe(ENTRY_DESCRIPTION);
  });

  it('trims surrounding whitespace', () => {
    expect(openUiDescription({ title: '  Title  ', description: '  Body text.\n' })).toBe('Title: Body text.');
  });

  it('is the title alone when the description is blank', () => {
    expect(openUiDescription({ title: 'Title', description: ' \n ' })).toBe('Title');
  });

  it('is empty when both parts are blank', () => {
    expect(openUiDescription({ title: ' ', description: '' })).toBe('');
  });

  it('cuts to the character cap', () => {
    const out = openUiDescription({ title: 'T', description: 'x'.repeat(MAX_AUTO_DESCRIPTION_CHARS * 2) });
    expect(out).toHaveLength(MAX_AUTO_DESCRIPTION_CHARS);
    expect(out.startsWith('T: xxx')).toBe(true);
  });
});

describe('openUiChipLabel', () => {
  it('shows the title and app', () => {
    expect(openUiChipLabel({ id: '119', title: ENTRY.title, app: ENTRY.app })).toBe(
      'Open UI: Drag Plus Into List Create Row — Things 3',
    );
  });
});

describe('openUiTagsText', () => {
  it('joins tags with a middle dot', () => {
    expect(openUiTagsText(['drag', 'list'])).toBe('drag · list');
  });

  it(`shows at most ${MAX_TAGS_SHOWN} tags`, () => {
    expect(openUiTagsText(['a', 'b', 'c', 'd', 'e'])).toBe('a · b · c');
  });

  it('is empty without tags', () => {
    expect(openUiTagsText([])).toBe('');
  });
});

describe('openUiSearchInput', () => {
  it('trims the query', () => {
    expect(openUiSearchInput('  drag ')).toEqual({ query: 'drag' });
  });

  it.each(['', '   '])('asks for the most snippets the server returns for the blank query %p', (query) => {
    expect(openUiSearchInput(query)).toEqual({ limit: MAX_OPENUI_RESULTS });
  });

  it('pins the result cap to the server maximum', () => {
    expect(MAX_OPENUI_RESULTS).toBe(24);
  });
});

describe('openUiMoreHint', () => {
  const HINT = 'Showing the first 24 snippets — refine your search to see more';
  const cases: Array<{ count: number; expected: string | null }> = [
    { count: 0, expected: null },
    { count: MAX_OPENUI_RESULTS - 1, expected: null },
    { count: MAX_OPENUI_RESULTS, expected: HINT },
  ];
  for (const { count, expected } of cases) {
    it(`${count} results -> ${expected === null ? 'no hint' : 'the hint'}`, () => {
      expect(openUiMoreHint(count)).toBe(expected);
    });
  }
});

describe('openUiPayload', () => {
  it('sends only the id', () => {
    expect(openUiPayload({ id: '119', title: ENTRY.title, app: ENTRY.app })).toEqual({ openUi: { id: '119' } });
  });

  it('is empty without a selection', () => {
    expect(openUiPayload(null)).toEqual({});
  });
});

describe('insertFormReducer', () => {
  it('starts with the default name, no description and no selection', () => {
    expect(initialInsertForm).toEqual({
      componentName: DEFAULT_COMPONENT_NAME,
      description: '',
      autoName: null,
      autoDescription: null,
      selection: null,
    });
  });

  it('fills an untouched form from the entry', () => {
    expect(apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY })).toEqual({
      componentName: ENTRY_NAME,
      description: ENTRY_DESCRIPTION,
      autoName: ENTRY_NAME,
      autoDescription: ENTRY_DESCRIPTION,
      selection: { id: ENTRY.id, title: ENTRY.title, app: ENTRY.app },
    });
  });

  it('never overwrites a typed name and description', () => {
    const typed = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
    );
    expect(apply(typed, { type: 'chooseOpenUi', entry: ENTRY })).toEqual({
      componentName: TYPED_NAME,
      description: TYPED_DESCRIPTION,
      autoName: null,
      autoDescription: null,
      selection: { id: ENTRY.id, title: ENTRY.title, app: ENTRY.app },
    });
  });

  it('fills only the untouched description when the name was typed', () => {
    const state = apply(initialInsertForm, { type: 'editName', value: TYPED_NAME }, { type: 'chooseOpenUi', entry: ENTRY });
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.autoName).toBeNull();
    expect(state.description).toBe(ENTRY_DESCRIPTION);
    expect(state.autoDescription).toBe(ENTRY_DESCRIPTION);
  });

  it('fills only the untouched name when the description was typed', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseOpenUi', entry: ENTRY },
    );
    expect(state.componentName).toBe(ENTRY_NAME);
    expect(state.autoName).toBe(ENTRY_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.autoDescription).toBeNull();
  });

  it('treats a blank typed description as untouched', () => {
    const state = apply(initialInsertForm, { type: 'editDescription', value: '   ' }, { type: 'chooseOpenUi', entry: ENTRY });
    expect(state.description).toBe(ENTRY_DESCRIPTION);
  });

  it('replaces auto-filled fields when another entry is picked', () => {
    const state = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY }, { type: 'chooseOpenUi', entry: OTHER });
    expect(state).toEqual({
      componentName: OTHER_NAME,
      description: OTHER_DESCRIPTION,
      autoName: OTHER_NAME,
      autoDescription: OTHER_DESCRIPTION,
      selection: { id: OTHER.id, title: OTHER.title, app: OTHER.app },
    });
  });

  it('keeps edits made after an auto-fill when another entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseOpenUi', entry: ENTRY },
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseOpenUi', entry: OTHER },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.autoName).toBeNull();
    expect(state.autoDescription).toBeNull();
    expect(state.selection?.id).toBe(OTHER.id);
  });

  it('keeps only the edited field after an auto-fill when another entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseOpenUi', entry: ENTRY },
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseOpenUi', entry: OTHER },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.description).toBe(OTHER_DESCRIPTION);
  });

  it('caps the auto-filled name at the component name limit', () => {
    const long: OpenUiSearchEntry = { ...OTHER, title: 'A'.repeat(MAX_COMPONENT_NAME_CHARS * 2) };
    expect(apply(initialInsertForm, { type: 'chooseOpenUi', entry: long }).componentName).toHaveLength(
      MAX_COMPONENT_NAME_CHARS,
    );
  });

  it('clears the selection and resets untouched auto-filled fields', () => {
    const state = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY }, { type: 'clearOpenUi' });
    expect(state).toEqual(initialInsertForm);
  });

  it('clears the selection but keeps typed fields', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseOpenUi', entry: ENTRY },
      { type: 'clearOpenUi' },
    );
    expect(state).toEqual({
      componentName: TYPED_NAME,
      description: '',
      autoName: null,
      autoDescription: null,
      selection: null,
    });
  });

  it('clears the auto-filled name but keeps a typed description', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseOpenUi', entry: ENTRY },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'clearOpenUi' },
    );
    expect(state.componentName).toBe(DEFAULT_COMPONENT_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.selection).toBeNull();
  });

  it('updates only the edited field', () => {
    const filled = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY });
    expect(insertFormReducer(filled, { type: 'editName', value: TYPED_NAME })).toEqual({
      ...filled,
      componentName: TYPED_NAME,
    });
    expect(insertFormReducer(filled, { type: 'editDescription', value: TYPED_DESCRIPTION })).toEqual({
      ...filled,
      description: TYPED_DESCRIPTION,
    });
  });
});
