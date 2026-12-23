import { describe, expect, it } from 'bun:test';
import { MAX_INSERT_PROPS } from '../../shared/insertProps';
import { isComponentName } from './insertClient';
import { MAX_COMPONENT_NAME_CHARS, MAX_DERIVED_NAME_CHARS } from './openUiClient';
import type { LuceSearchEntry } from './luceClient';
import type { OpenUiSearchEntry } from './openUiClient';
import {
  DEFAULT_COMPONENT_NAME,
  MAX_AUTO_DESCRIPTION_CHARS,
  MAX_OPENUI_RESULTS,
  MAX_REUSABLES_RESULTS,
  MAX_TAGS_SHOWN,
  REUSABLES_RESERVED_NAMES,
  componentNameForPick,
  PLACEMENT_CHOICES,
  initialInsertForm,
  initialInsertOptions,
  insertFormReducer,
  insertOptionsPayload,
  insertPayload,
  luceChipLabel,
  luceDescription,
  luceSearchInput,
  openUiChipLabel,
  openUiDescription,
  openUiMoreHint,
  openUiSearchInput,
  openUiTagsText,
  reusablesChipLabel,
  reusablesNameFromTitle,
  reusablesSearchInput,
  selectionChipLabel,
  shouldAutofillDescription,
  shouldAutofillName,
  type InsertFormState,
  type LuceSelection,
  type OpenUiSelection,
  type ReusablesSelection,
} from './openUiPanel';
import type { ReusablesSearchEntry } from './reusablesClient';

const ENTRY: OpenUiSearchEntry = {
  id: '119',
  title: 'Drag Plus Into List Create Row',
  app: 'Things 3',
  category: 'Gestures',
  tags: ['drag', 'list'],
  description: 'Dragging the plus button into a list creates a row.',
};
const ENTRY_NAME = 'DragPlusIntoList';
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

const OPEN_UI_SELECTION: OpenUiSelection = { source: 'openUi', id: ENTRY.id, title: ENTRY.title, app: ENTRY.app };
const OTHER_SELECTION: OpenUiSelection = { source: 'openUi', id: OTHER.id, title: OTHER.title, app: OTHER.app };

const RNU_ENTRY: ReusablesSearchEntry = {
  name: 'sign-in-form',
  title: 'Sign In Form',
  kind: 'block',
  description: 'An email and password form.',
  dependencies: [],
  docsUrl: 'https://reactnativereusables.com/docs/blocks/sign-in-form',
};
const RNU_NAME = 'SignInForm';
const RNU_DESCRIPTION = 'Sign In Form: An email and password form.';
const RNU_SELECTION: ReusablesSelection = {
  source: 'reusables',
  name: RNU_ENTRY.name,
  title: RNU_ENTRY.title,
  kind: RNU_ENTRY.kind,
};

const RNU_OTHER: ReusablesSearchEntry = {
  name: 'card',
  title: 'Card',
  kind: 'component',
  description: 'A card container.',
  dependencies: [],
  docsUrl: '',
};
const RNU_OTHER_SELECTION: ReusablesSelection = {
  source: 'reusables',
  name: RNU_OTHER.name,
  title: RNU_OTHER.title,
  kind: RNU_OTHER.kind,
};

const LUCE_ENTRY: LuceSearchEntry = {
  slug: 'shimmer-text',
  name: 'ShimmerText',
  packageName: '@luce/shimmer-text',
  description: 'Text with a moving highlight.',
  docsUrl: 'https://luce.example/docs/shimmer-text',
};
const LUCE_NAME = 'ShimmerText';
const LUCE_DESCRIPTION = 'ShimmerText: Text with a moving highlight.';
const LUCE_SELECTION: LuceSelection = {
  source: 'luce',
  slug: LUCE_ENTRY.slug,
  name: LUCE_ENTRY.name,
  packageName: LUCE_ENTRY.packageName,
};

const LUCE_OTHER: LuceSearchEntry = {
  slug: 'stream-text',
  name: 'StreamText',
  packageName: '@luce/stream-text',
  description: 'Streams text in word by word.',
  docsUrl: '',
};
const LUCE_OTHER_NAME = 'StreamText';
const LUCE_OTHER_DESCRIPTION = 'StreamText: Streams text in word by word.';
const LUCE_OTHER_SELECTION: LuceSelection = {
  source: 'luce',
  slug: LUCE_OTHER.slug,
  name: LUCE_OTHER.name,
  packageName: LUCE_OTHER.packageName,
};

const NO_TAKEN_NAMES: readonly string[] = [];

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
    expect(openUiChipLabel(OPEN_UI_SELECTION)).toBe(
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

describe('insertPayload', () => {
  it('sends only the Open UI id', () => {
    expect(insertPayload(OPEN_UI_SELECTION)).toEqual({ openUi: { id: '119' } });
  });

  it('sends only the Reusables name', () => {
    expect(insertPayload(RNU_SELECTION)).toEqual({ reusables: { name: 'sign-in-form' } });
  });

  it('sends only the Luce slug', () => {
    expect(insertPayload(LUCE_SELECTION)).toEqual({ luce: { slug: 'shimmer-text' } });
  });

  it.each([
    ['Open UI', OPEN_UI_SELECTION],
    ['Reusables', RNU_SELECTION],
    ['Luce', LUCE_SELECTION],
  ] as const)('sends exactly one reference for %s', (_label, selection) => {
    expect(Object.keys(insertPayload(selection))).toHaveLength(1);
  });

  it('is empty without a selection', () => {
    expect(insertPayload(null)).toEqual({});
  });
});

describe('reusablesChipLabel and selectionChipLabel', () => {
  it('shows the Reusables title and kind', () => {
    expect(reusablesChipLabel(RNU_SELECTION)).toBe('Reusables: Sign In Form — block');
  });

  it('dispatches on the selection source', () => {
    expect(selectionChipLabel(RNU_SELECTION)).toBe('Reusables: Sign In Form — block');
    expect(selectionChipLabel(OPEN_UI_SELECTION)).toBe('Open UI: Drag Plus Into List Create Row — Things 3');
    expect(selectionChipLabel(LUCE_SELECTION)).toBe('Luce: ShimmerText — @luce/shimmer-text');
  });
});

describe('luceChipLabel', () => {
  it('shows the name and package', () => {
    expect(luceChipLabel(LUCE_SELECTION)).toBe('Luce: ShimmerText — @luce/shimmer-text');
  });
});

describe('luceDescription', () => {
  it('joins the name and description', () => {
    expect(luceDescription(LUCE_ENTRY)).toBe(LUCE_DESCRIPTION);
  });

  it('trims surrounding whitespace', () => {
    expect(luceDescription({ name: '  Name  ', description: '  Body text.\n' })).toBe('Name: Body text.');
  });

  it('is the name alone when the description is blank', () => {
    expect(luceDescription({ name: 'Name', description: ' \n ' })).toBe('Name');
  });

  it('is empty when both parts are blank', () => {
    expect(luceDescription({ name: ' ', description: '' })).toBe('');
  });

  it('cuts to the character cap', () => {
    const out = luceDescription({ name: 'N', description: 'x'.repeat(MAX_AUTO_DESCRIPTION_CHARS * 2) });
    expect(out).toHaveLength(MAX_AUTO_DESCRIPTION_CHARS);
    expect(out.startsWith('N: xxx')).toBe(true);
  });
});

describe('luceSearchInput', () => {
  it('trims the query', () => {
    expect(luceSearchInput('  shimmer ')).toEqual({ query: 'shimmer' });
  });

  it.each(['', '   '])('is empty for the blank query %p', (query) => {
    expect(luceSearchInput(query)).toEqual({});
  });
});

describe('reusablesSearchInput', () => {
  it('trims the query and pins the limit', () => {
    expect(reusablesSearchInput('  button ', null)).toEqual({ query: 'button', limit: MAX_REUSABLES_RESULTS });
  });

  it.each(['', '   '])('omits a blank query %p', (query) => {
    expect(reusablesSearchInput(query, null)).toEqual({ limit: MAX_REUSABLES_RESULTS });
  });

  it.each(['component', 'block'] as const)('includes the %s kind filter', (kind) => {
    expect(reusablesSearchInput('form', kind)).toEqual({ query: 'form', kind, limit: MAX_REUSABLES_RESULTS });
  });

  it('pins the result cap to the server maximum', () => {
    expect(MAX_REUSABLES_RESULTS).toBe(48);
  });
});

describe('REUSABLES_RESERVED_NAMES', () => {
  it('lists the React Native names a generated component must not shadow', () => {
    expect([...REUSABLES_RESERVED_NAMES].sort()).toEqual(
      [
        'Text',
        'View',
        'Image',
        'Switch',
        'TextInput',
        'Pressable',
        'Modal',
        'ScrollView',
        'FlatList',
        'SectionList',
        'ActivityIndicator',
        'TouchableOpacity',
        'KeyboardAvoidingView',
        'SafeAreaView',
        'StatusBar',
        'RefreshControl',
      ].sort(),
    );
  });
});

describe('reusablesNameFromTitle', () => {
  const longBase = `A${'a'.repeat(MAX_DERIVED_NAME_CHARS - 1)}`;
  const longExample = `${longBase}Example`;
  const cases: Array<{ label: string; title: string; taken: string[]; expected: string }> = [
    { label: 'a free name is kept', title: 'Button', taken: [], expected: 'Button' },
    {
      label: 'a long title is cut to its first words',
      title: 'List Item Accordion Expand Interaction',
      taken: [],
      expected: 'ListItemAccordionExpand',
    },
    {
      label: 'a cut name that is taken keeps its whole stem before Example',
      title: 'List Item Accordion Expand Interaction',
      taken: ['ListItemAccordionExpand'],
      expected: 'ListItemAccordionExpandExample',
    },
    {
      label: 'a title sharing its first words with a taken name gets Example',
      title: 'List Item Accordion Expand Collapse',
      taken: ['ListItemAccordionExpand'],
      expected: 'ListItemAccordionExpandExample',
    },
    {
      label: 'a title starting with a symbol and digit is kept valid',
      title: '#1 Habit Streak Counter Widget',
      taken: ['Ui1HabitStreakCounter'],
      expected: 'Ui1HabitStreakCounterExample',
    },
    { label: 'an unrelated taken name is ignored', title: 'Button', taken: ['Card'], expected: 'Button' },
    { label: 'a taken name gets Example', title: 'Button', taken: ['Button'], expected: 'ButtonExample' },
    { label: 'a reserved name gets Example', title: 'Text', taken: [], expected: 'TextExample' },
    { label: 'a reserved multi-word name gets Example', title: 'scroll view', taken: [], expected: 'ScrollViewExample' },
    {
      label: 'a taken Example name gets 2',
      title: 'Button',
      taken: ['Button', 'ButtonExample'],
      expected: 'ButtonExample2',
    },
    {
      label: 'a taken numbered name gets the next number',
      title: 'Button',
      taken: ['Button', 'ButtonExample', 'ButtonExample2'],
      expected: 'ButtonExample3',
    },
    { label: 'a reserved name with Example taken gets 2', title: 'View', taken: ['ViewExample'], expected: 'ViewExample2' },
    { label: 'a title at the cap is kept', title: longBase, taken: [], expected: longBase },
    { label: 'a name at the cap keeps its whole stem before Example', title: longBase, taken: [longBase], expected: longExample },
    {
      label: 'an Example name at the cap is numbered',
      title: longBase,
      taken: [longBase, longExample],
      expected: `${longExample}2`,
    },
    { label: 'a digit prefix is kept valid', title: '3D Card', taken: [], expected: 'Ui3DCard' },
    { label: 'an untitled entry falls back', title: '', taken: ['OpenUiComponent'], expected: 'OpenUiComponentExample' },
  ];
  for (const { label, title, taken, expected } of cases) {
    it(`${label}: ${JSON.stringify(title.slice(0, 12))} -> ${expected}`, () => {
      expect(reusablesNameFromTitle(title, taken)).toBe(expected);
    });
  }

  it.each([
    ['Button', []],
    ['Text', []],
    ['Text', ['TextExample', 'TextExample2']],
    ['3D Card', ['Ui3DCard']],
    ['x'.repeat(100), ['X'.repeat(1), `X${'x'.repeat(MAX_DERIVED_NAME_CHARS - 1)}`]],
    ['List Item Accordion Expand Interaction', ['ListItemAccordionExpand', 'ListItemAccordionExpandExample']],
    ['', ['OpenUiComponent', 'OpenUiComponentExample', 'OpenUiComponentExample2']],
  ] as Array<[string, string[]]>)('always yields a valid, free, unreserved name for %p', (title, taken) => {
    const name = reusablesNameFromTitle(title, taken);
    expect(isComponentName(name)).toBe(true);
    expect(name.length).toBeLessThanOrEqual(MAX_COMPONENT_NAME_CHARS);
    expect(taken).not.toContain(name);
    expect(REUSABLES_RESERVED_NAMES.has(name)).toBe(false);
  });
});

describe('componentNameForPick', () => {
  const longBase = `A${'a'.repeat(MAX_DERIVED_NAME_CHARS - 1)}`;
  const longExample = `${longBase}Example`;
  const cases: Array<{ label: string; title: string; taken: string[]; expected: string }> = [
    { label: 'a free name is kept', title: 'Button', taken: [], expected: 'Button' },
    { label: 'a taken name gets Example', title: 'Button', taken: ['Button'], expected: 'ButtonExample' },
    { label: 'a reserved name gets Example', title: 'Text', taken: [], expected: 'TextExample' },
    {
      label: 'a taken Example name gets 2',
      title: 'Button',
      taken: ['Button', 'ButtonExample'],
      expected: 'ButtonExample2',
    },
    { label: 'a title at the cap is kept', title: longBase, taken: [], expected: longBase },
    { label: 'a name at the cap keeps its whole stem before Example', title: longBase, taken: [longBase], expected: longExample },
    { label: 'a digit prefix is kept valid', title: '3D Card', taken: [], expected: 'Ui3DCard' },
    { label: 'a Luce name is kept', title: 'ShimmerText', taken: [], expected: 'ShimmerText' },
    { label: 'a taken Luce name gets Example', title: 'ShimmerText', taken: ['ShimmerText'], expected: 'ShimmerTextExample' },
  ];
  for (const { label, title, taken, expected } of cases) {
    it(`${label}: ${JSON.stringify(title.slice(0, 12))} -> ${expected}`, () => {
      expect(componentNameForPick(title, taken)).toBe(expected);
    });
  }

  it.each([
    ['Button', []],
    ['Text', ['TextExample', 'TextExample2']],
    ['3D Card', ['Ui3DCard']],
    ['x'.repeat(100), [`X${'x'.repeat(MAX_DERIVED_NAME_CHARS - 1)}`]],
    ['', ['OpenUiComponent', 'OpenUiComponentExample']],
    ['日本語', ['OpenUiComponent']],
  ] as Array<[string, string[]]>)('always yields a valid, free, unreserved name for %p', (title, taken) => {
    const name = componentNameForPick(title, taken);
    expect(isComponentName(name)).toBe(true);
    expect(name.length).toBeLessThanOrEqual(MAX_COMPONENT_NAME_CHARS);
    expect(taken).not.toContain(name);
    expect(REUSABLES_RESERVED_NAMES.has(name)).toBe(false);
  });

  it('is what reusablesNameFromTitle returns', () => {
    for (const [title, taken] of [['Button', ['Button']], ['View', []], ['Card', ['Other']]] as Array<[string, string[]]>) {
      expect(reusablesNameFromTitle(title, taken)).toBe(componentNameForPick(title, taken));
    }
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
    expect(apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] })).toEqual({
      componentName: ENTRY_NAME,
      description: ENTRY_DESCRIPTION,
      autoName: ENTRY_NAME,
      autoDescription: ENTRY_DESCRIPTION,
      selection: OPEN_UI_SELECTION,
    });
  });

  it('never overwrites a typed name and description', () => {
    const typed = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
    );
    expect(apply(typed, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] })).toEqual({
      componentName: TYPED_NAME,
      description: TYPED_DESCRIPTION,
      autoName: null,
      autoDescription: null,
      selection: OPEN_UI_SELECTION,
    });
  });

  it('fills only the untouched description when the name was typed', () => {
    const state = apply(initialInsertForm, { type: 'editName', value: TYPED_NAME }, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] });
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.autoName).toBeNull();
    expect(state.description).toBe(ENTRY_DESCRIPTION);
    expect(state.autoDescription).toBe(ENTRY_DESCRIPTION);
  });

  it('fills only the untouched name when the description was typed', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
    );
    expect(state.componentName).toBe(ENTRY_NAME);
    expect(state.autoName).toBe(ENTRY_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.autoDescription).toBeNull();
  });

  it('treats a blank typed description as untouched', () => {
    const state = apply(initialInsertForm, { type: 'editDescription', value: '   ' }, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] });
    expect(state.description).toBe(ENTRY_DESCRIPTION);
  });

  it('replaces auto-filled fields when another entry is picked', () => {
    const state = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] }, { type: 'chooseOpenUi', entry: OTHER, takenNames: [] });
    expect(state).toEqual({
      componentName: OTHER_NAME,
      description: OTHER_DESCRIPTION,
      autoName: OTHER_NAME,
      autoDescription: OTHER_DESCRIPTION,
      selection: OTHER_SELECTION,
    });
  });

  it('keeps edits made after an auto-fill when another entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseOpenUi', entry: OTHER, takenNames: [] },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.autoName).toBeNull();
    expect(state.autoDescription).toBeNull();
    expect(state.selection).toEqual(OTHER_SELECTION);
  });

  it('keeps only the edited field after an auto-fill when another entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseOpenUi', entry: OTHER, takenNames: [] },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.description).toBe(OTHER_DESCRIPTION);
  });

  it('caps the auto-filled name at the derived name limit', () => {
    const long: OpenUiSearchEntry = { ...OTHER, title: 'A'.repeat(MAX_COMPONENT_NAME_CHARS * 2) };
    expect(apply(initialInsertForm, { type: 'chooseOpenUi', entry: long, takenNames: [] }).componentName).toHaveLength(
      MAX_DERIVED_NAME_CHARS,
    );
  });

  it('auto-fills a short name for a long Open UI title', () => {
    const long: OpenUiSearchEntry = { ...OTHER, title: 'List Item Accordion Expand Interaction' };
    expect(apply(initialInsertForm, { type: 'chooseOpenUi', entry: long, takenNames: [] }).componentName).toBe('ListItemAccordionExpand');
  });

  it('adds an Example suffix to an Open UI name already used in the parent', () => {
    const taken = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [ENTRY_NAME] });
    expect(taken.componentName).toBe('DragPlusIntoListExample');
    const parentTaken = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY, takenNames: ['HabitCard'] });
    expect(parentTaken.componentName).toBe(ENTRY_NAME);
  });

  it('clears the selection and resets untouched auto-filled fields', () => {
    const state = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] }, { type: 'clearSelection' });
    expect(state).toEqual(initialInsertForm);
  });

  it('clears the selection but keeps typed fields', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
      { type: 'clearSelection' },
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
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'clearSelection' },
    );
    expect(state.componentName).toBe(DEFAULT_COMPONENT_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.selection).toBeNull();
  });

  it('updates only the edited field', () => {
    const filled = apply(initialInsertForm, { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] });
    expect(insertFormReducer(filled, { type: 'editName', value: TYPED_NAME })).toEqual({
      ...filled,
      componentName: TYPED_NAME,
    });
    expect(insertFormReducer(filled, { type: 'editDescription', value: TYPED_DESCRIPTION })).toEqual({
      ...filled,
      description: TYPED_DESCRIPTION,
    });
  });

  it('fills an untouched form from a Reusables entry', () => {
    expect(
      apply(initialInsertForm, { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES }),
    ).toEqual({
      componentName: RNU_NAME,
      description: RNU_DESCRIPTION,
      autoName: RNU_NAME,
      autoDescription: RNU_DESCRIPTION,
      selection: RNU_SELECTION,
    });
  });

  it('names a Reusables pick away from taken and reserved names', () => {
    const taken = apply(initialInsertForm, {
      type: 'chooseReusables',
      entry: RNU_ENTRY,
      takenNames: [RNU_NAME],
    });
    expect(taken.componentName).toBe('SignInFormExample');
    expect(taken.autoName).toBe('SignInFormExample');
    const reserved = apply(initialInsertForm, {
      type: 'chooseReusables',
      entry: { ...RNU_OTHER, title: 'Text' },
      takenNames: NO_TAKEN_NAMES,
    });
    expect(reserved.componentName).toBe('TextExample');
  });

  it('never overwrites a typed name and description with a Reusables entry', () => {
    const typed = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
    );
    expect(apply(typed, { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES })).toEqual({
      componentName: TYPED_NAME,
      description: TYPED_DESCRIPTION,
      autoName: null,
      autoDescription: null,
      selection: RNU_SELECTION,
    });
  });

  it('fills only the untouched field from a Reusables entry', () => {
    const nameTyped = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
    );
    expect(nameTyped.componentName).toBe(TYPED_NAME);
    expect(nameTyped.autoName).toBeNull();
    expect(nameTyped.description).toBe(RNU_DESCRIPTION);
    const descriptionTyped = apply(
      initialInsertForm,
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
    );
    expect(descriptionTyped.componentName).toBe(RNU_NAME);
    expect(descriptionTyped.description).toBe(TYPED_DESCRIPTION);
    expect(descriptionTyped.autoDescription).toBeNull();
  });

  it('replaces auto-filled fields when another Reusables entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'chooseReusables', entry: RNU_OTHER, takenNames: NO_TAKEN_NAMES },
    );
    expect(state).toEqual({
      componentName: 'Card',
      description: 'Card: A card container.',
      autoName: 'Card',
      autoDescription: 'Card: A card container.',
      selection: RNU_OTHER_SELECTION,
    });
  });

  it('keeps edits made after a Reusables auto-fill when another entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseReusables', entry: RNU_OTHER, takenNames: NO_TAKEN_NAMES },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.autoName).toBeNull();
    expect(state.autoDescription).toBeNull();
    expect(state.selection).toEqual(RNU_OTHER_SELECTION);
  });

  it('replaces an Open UI selection when a Reusables entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
    );
    expect(state.selection).toEqual(RNU_SELECTION);
    expect(state.componentName).toBe(RNU_NAME);
    expect(state.description).toBe(RNU_DESCRIPTION);
    expect(insertPayload(state.selection)).toEqual({ reusables: { name: RNU_ENTRY.name } });
  });

  it('replaces a Reusables selection when an Open UI entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
    );
    expect(state.selection).toEqual(OPEN_UI_SELECTION);
    expect(state.componentName).toBe(ENTRY_NAME);
    expect(state.description).toBe(ENTRY_DESCRIPTION);
    expect(insertPayload(state.selection)).toEqual({ openUi: { id: ENTRY.id } });
  });

  it('keeps a typed name when switching between sources', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.autoName).toBeNull();
  });

  it('clears a Reusables selection and resets untouched auto-filled fields', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'clearSelection' },
    );
    expect(state).toEqual(initialInsertForm);
  });

  it('clears a Reusables selection but keeps typed fields', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'clearSelection' },
    );
    expect(state).toEqual({
      componentName: TYPED_NAME,
      description: TYPED_DESCRIPTION,
      autoName: null,
      autoDescription: null,
      selection: null,
    });
  });

  it('fills an untouched form from a Luce entry', () => {
    expect(apply(initialInsertForm, { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES })).toEqual({
      componentName: LUCE_NAME,
      description: LUCE_DESCRIPTION,
      autoName: LUCE_NAME,
      autoDescription: LUCE_DESCRIPTION,
      selection: LUCE_SELECTION,
    });
  });

  it('names a Luce pick away from taken and reserved names', () => {
    const taken = apply(initialInsertForm, { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: [LUCE_NAME] });
    expect(taken.componentName).toBe('ShimmerTextExample');
    expect(taken.autoName).toBe('ShimmerTextExample');
    const reserved = apply(initialInsertForm, {
      type: 'chooseLuce',
      entry: { ...LUCE_OTHER, name: 'Text' },
      takenNames: NO_TAKEN_NAMES,
    });
    expect(reserved.componentName).toBe('TextExample');
    expect(isComponentName(reserved.componentName)).toBe(true);
  });

  it('never overwrites a typed name and description with a Luce entry', () => {
    const typed = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
    );
    expect(apply(typed, { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES })).toEqual({
      componentName: TYPED_NAME,
      description: TYPED_DESCRIPTION,
      autoName: null,
      autoDescription: null,
      selection: LUCE_SELECTION,
    });
  });

  it('fills only the untouched field from a Luce entry', () => {
    const nameTyped = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
    );
    expect(nameTyped.componentName).toBe(TYPED_NAME);
    expect(nameTyped.autoName).toBeNull();
    expect(nameTyped.description).toBe(LUCE_DESCRIPTION);
    const descriptionTyped = apply(
      initialInsertForm,
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
    );
    expect(descriptionTyped.componentName).toBe(LUCE_NAME);
    expect(descriptionTyped.description).toBe(TYPED_DESCRIPTION);
    expect(descriptionTyped.autoDescription).toBeNull();
  });

  it('replaces auto-filled fields when another Luce entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'chooseLuce', entry: LUCE_OTHER, takenNames: NO_TAKEN_NAMES },
    );
    expect(state).toEqual({
      componentName: LUCE_OTHER_NAME,
      description: LUCE_OTHER_DESCRIPTION,
      autoName: LUCE_OTHER_NAME,
      autoDescription: LUCE_OTHER_DESCRIPTION,
      selection: LUCE_OTHER_SELECTION,
    });
  });

  it('keeps edits made after a Luce auto-fill when another entry is picked', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseLuce', entry: LUCE_OTHER, takenNames: NO_TAKEN_NAMES },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.description).toBe(TYPED_DESCRIPTION);
    expect(state.autoName).toBeNull();
    expect(state.autoDescription).toBeNull();
    expect(state.selection).toEqual(LUCE_OTHER_SELECTION);
  });

  it.each([
    ['Open UI', { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] }],
    ['Reusables', { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES }],
  ] as const)('replaces a %s selection when a Luce entry is picked', (_label, first) => {
    const state = apply(initialInsertForm, first, {
      type: 'chooseLuce',
      entry: LUCE_ENTRY,
      takenNames: NO_TAKEN_NAMES,
    });
    expect(state.selection).toEqual(LUCE_SELECTION);
    expect(state.componentName).toBe(LUCE_NAME);
    expect(state.description).toBe(LUCE_DESCRIPTION);
    expect(insertPayload(state.selection)).toEqual({ luce: { slug: LUCE_ENTRY.slug } });
  });

  it.each([
    ['Open UI', { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] }, ENTRY_NAME, { openUi: { id: ENTRY.id } }],
    [
      'Reusables',
      { type: 'chooseReusables', entry: RNU_ENTRY, takenNames: NO_TAKEN_NAMES },
      RNU_NAME,
      { reusables: { name: RNU_ENTRY.name } },
    ],
  ] as const)('replaces a Luce selection when a %s entry is picked', (_label, next, name, payload) => {
    const state = apply(initialInsertForm, { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES }, next);
    expect(state.componentName).toBe(name);
    expect(insertPayload(state.selection)).toEqual(payload);
  });

  it('keeps a typed name when switching from Luce to another source', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'chooseOpenUi', entry: ENTRY, takenNames: [] },
    );
    expect(state.componentName).toBe(TYPED_NAME);
    expect(state.autoName).toBeNull();
  });

  it('clears a Luce selection and resets untouched auto-filled fields', () => {
    const state = apply(
      initialInsertForm,
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'clearSelection' },
    );
    expect(state).toEqual(initialInsertForm);
  });

  it('clears a Luce selection but keeps typed fields', () => {
    const state = apply(
      initialInsertForm,
      { type: 'editName', value: TYPED_NAME },
      { type: 'editDescription', value: TYPED_DESCRIPTION },
      { type: 'chooseLuce', entry: LUCE_ENTRY, takenNames: NO_TAKEN_NAMES },
      { type: 'clearSelection' },
    );
    expect(state).toEqual({
      componentName: TYPED_NAME,
      description: TYPED_DESCRIPTION,
      autoName: null,
      autoDescription: null,
      selection: null,
    });
  });
});

describe('insert placement and props', () => {
  it('starts at the end with no props, which adds nothing to the request', () => {
    expect(initialInsertOptions).toEqual({ placement: 'end', propsText: '' });
    expect(insertOptionsPayload(initialInsertOptions)).toEqual({ ok: true, payload: {} });
  });

  it('offers a start and an end chip', () => {
    expect(PLACEMENT_CHOICES).toEqual([
      { placement: 'start', label: 'Add at start' },
      { placement: 'end', label: 'Add at end' },
    ]);
  });

  it('sends start and parsed props', () => {
    expect(insertOptionsPayload({ placement: 'start', propsText: 'label=Today\ncount=3\nenabled=true' })).toEqual({
      ok: true,
      payload: { placement: 'start', props: { label: 'Today', count: 3, enabled: true } },
    });
  });

  it.each([
    ['my-label=x', '"my-label" is not a valid prop name'],
    [Array.from({ length: MAX_INSERT_PROPS + 1 }, (_, index) => `p${index}=${index}`).join('\n'), 'too many props'],
  ])('blocks Send with an inline error for %p', (propsText, expected) => {
    const result = insertOptionsPayload({ placement: 'end', propsText });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toContain(expected);
  });
});
