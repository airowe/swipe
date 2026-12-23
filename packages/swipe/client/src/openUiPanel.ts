import { DEFAULT_PLACEMENT, parseInsertProps, type InsertOptions, type InsertPlacement } from '../../shared/insertProps';
import {
  MAX_COMPONENT_NAME_CHARS,
  componentNameFromTitle,
  type OpenUiSearchEntry,
  type OpenUiSearchInput,
} from './openUiClient';
import type { LuceSearchEntry, LuceSearchInput } from './luceClient';
import type { ReusablesKind, ReusablesSearchEntry, ReusablesSearchInput } from './reusablesClient';

export const DEFAULT_COMPONENT_NAME = 'NewComponent';
export const MAX_AUTO_DESCRIPTION_CHARS = 1000;
export const MAX_TAGS_SHOWN = 3;
export const MAX_OPENUI_RESULTS = 24;
export const MAX_REUSABLES_RESULTS = 48;

export const REUSABLES_RESERVED_NAMES: ReadonlySet<string> = new Set([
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
]);

const EXAMPLE_SUFFIX = 'Example';

const TAG_SEPARATOR = ' · ';

export type OpenUiSelection = { source: 'openUi'; id: string; title: string; app: string };
export type ReusablesSelection = { source: 'reusables'; name: string; title: string; kind: ReusablesKind };
export type LuceSelection = { source: 'luce'; slug: string; name: string; packageName: string };
export type InsertSelection = OpenUiSelection | ReusablesSelection | LuceSelection;

export type InsertFormState = {
  componentName: string;
  description: string;
  autoName: string | null;
  autoDescription: string | null;
  selection: InsertSelection | null;
};

export type InsertFormAction =
  | { type: 'editName'; value: string }
  | { type: 'editDescription'; value: string }
  | { type: 'chooseOpenUi'; entry: OpenUiSearchEntry; takenNames: readonly string[] }
  | { type: 'chooseReusables'; entry: ReusablesSearchEntry; takenNames: readonly string[] }
  | { type: 'chooseLuce'; entry: LuceSearchEntry; takenNames: readonly string[] }
  | { type: 'clearSelection' };

export type InsertPayload = { openUi?: { id: string }; reusables?: { name: string }; luce?: { slug: string } };

export type InsertOptionsForm = { placement: InsertPlacement; propsText: string };

export const initialInsertOptions: InsertOptionsForm = { placement: DEFAULT_PLACEMENT, propsText: '' };

export const PLACEMENT_CHOICES: ReadonlyArray<{ placement: InsertPlacement; label: string }> = [
  { placement: 'start', label: 'Add at start' },
  { placement: 'end', label: 'Add at end' },
];

export type InsertOptionsResult = { ok: true; payload: InsertOptions } | { ok: false; error: string };

// The defaults (end, no props) add nothing, so a plain insert sends the same body as before.
export function insertOptionsPayload(form: InsertOptionsForm): InsertOptionsResult {
  const parsed = parseInsertProps(form.propsText);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    payload: {
      ...(form.placement === 'start' ? { placement: form.placement } : {}),
      ...(Object.keys(parsed.props).length > 0 ? { props: parsed.props } : {}),
    },
  };
}

export const initialInsertForm: InsertFormState = {
  componentName: DEFAULT_COMPONENT_NAME,
  description: '',
  autoName: null,
  autoDescription: null,
  selection: null,
};

export function shouldAutofillName(current: string, autoName: string | null): boolean {
  const trimmed = current.trim();
  return trimmed === '' || trimmed === DEFAULT_COMPONENT_NAME || current === autoName;
}

export function shouldAutofillDescription(current: string, autoDescription: string | null): boolean {
  return current.trim() === '' || current === autoDescription;
}

export function openUiDescription(entry: Pick<OpenUiSearchEntry, 'title' | 'description'>): string {
  const title = entry.title.trim();
  const description = entry.description.trim();
  const joined = description ? `${title}: ${description}` : title;
  return joined.trim().slice(0, MAX_AUTO_DESCRIPTION_CHARS);
}

export function luceDescription(entry: Pick<LuceSearchEntry, 'name' | 'description'>): string {
  const name = entry.name.trim();
  const description = entry.description.trim();
  const joined = description ? `${name}: ${description}` : name;
  return joined.trim().slice(0, MAX_AUTO_DESCRIPTION_CHARS);
}

export function openUiChipLabel(selection: OpenUiSelection): string {
  return `Open UI: ${selection.title} — ${selection.app}`;
}

export function reusablesChipLabel(selection: ReusablesSelection): string {
  return `Reusables: ${selection.title} — ${selection.kind}`;
}

export function luceChipLabel(selection: LuceSelection): string {
  return `Luce: ${selection.name} — ${selection.packageName}`;
}

export function selectionChipLabel(selection: InsertSelection): string {
  switch (selection.source) {
    case 'openUi':
      return openUiChipLabel(selection);
    case 'reusables':
      return reusablesChipLabel(selection);
    case 'luce':
      return luceChipLabel(selection);
  }
}

export function openUiTagsText(tags: string[]): string {
  return tags.slice(0, MAX_TAGS_SHOWN).join(TAG_SEPARATOR);
}

export function openUiSearchInput(query: string): OpenUiSearchInput {
  const trimmed = query.trim();
  return trimmed ? { query: trimmed } : { limit: MAX_OPENUI_RESULTS };
}

export function openUiMoreHint(count: number): string | null {
  return count >= MAX_OPENUI_RESULTS
    ? `Showing the first ${MAX_OPENUI_RESULTS} snippets — refine your search to see more`
    : null;
}

export function reusablesSearchInput(query: string, kind: ReusablesKind | null): ReusablesSearchInput {
  const trimmed = query.trim();
  return {
    ...(trimmed ? { query: trimmed } : {}),
    ...(kind ? { kind } : {}),
    limit: MAX_REUSABLES_RESULTS,
  };
}

export function luceSearchInput(query: string): LuceSearchInput {
  const trimmed = query.trim();
  return trimmed ? { query: trimmed } : {};
}

export function insertPayload(selection: InsertSelection | null): InsertPayload {
  if (!selection) return {};
  switch (selection.source) {
    case 'openUi':
      return { openUi: { id: selection.id } };
    case 'reusables':
      return { reusables: { name: selection.name } };
    case 'luce':
      return { luce: { slug: selection.slug } };
  }
}

function isUnavailable(name: string, takenNames: readonly string[]): boolean {
  return REUSABLES_RESERVED_NAMES.has(name) || takenNames.includes(name);
}

function withSuffix(stem: string, suffix: string): string {
  return stem.length + suffix.length <= MAX_COMPONENT_NAME_CHARS
    ? stem + suffix
    : stem.slice(0, MAX_COMPONENT_NAME_CHARS - suffix.length) + suffix;
}

export function componentNameForPick(title: string, takenNames: readonly string[]): string {
  const base = componentNameFromTitle(title);
  if (!isUnavailable(base, takenNames)) return base;
  const example = withSuffix(base, EXAMPLE_SUFFIX);
  let candidate = example;
  for (let attempt = 2; isUnavailable(candidate, takenNames); attempt += 1) {
    candidate = withSuffix(example, String(attempt));
  }
  return candidate;
}

export function reusablesNameFromTitle(title: string, takenNames: readonly string[]): string {
  return componentNameForPick(title, takenNames);
}

function autofill(
  state: InsertFormState,
  name: string,
  description: string,
  selection: InsertSelection,
): InsertFormState {
  const fillName = shouldAutofillName(state.componentName, state.autoName);
  const fillDescription = shouldAutofillDescription(state.description, state.autoDescription);
  return {
    componentName: fillName ? name : state.componentName,
    description: fillDescription ? description : state.description,
    autoName: fillName ? name : null,
    autoDescription: fillDescription ? description : null,
    selection,
  };
}

function chooseOpenUiEntry(
  state: InsertFormState,
  entry: OpenUiSearchEntry,
  takenNames: readonly string[],
): InsertFormState {
  return autofill(state, componentNameForPick(entry.title, takenNames), openUiDescription(entry), {
    source: 'openUi',
    id: entry.id,
    title: entry.title,
    app: entry.app,
  });
}

function chooseReusablesEntry(
  state: InsertFormState,
  entry: ReusablesSearchEntry,
  takenNames: readonly string[],
): InsertFormState {
  return autofill(state, reusablesNameFromTitle(entry.title, takenNames), openUiDescription(entry), {
    source: 'reusables',
    name: entry.name,
    title: entry.title,
    kind: entry.kind,
  });
}

function chooseLuceEntry(
  state: InsertFormState,
  entry: LuceSearchEntry,
  takenNames: readonly string[],
): InsertFormState {
  return autofill(state, componentNameForPick(entry.name, takenNames), luceDescription(entry), {
    source: 'luce',
    slug: entry.slug,
    name: entry.name,
    packageName: entry.packageName,
  });
}

function clearSelection(state: InsertFormState): InsertFormState {
  const resetName = state.autoName !== null && state.componentName === state.autoName;
  const resetDescription = state.autoDescription !== null && state.description === state.autoDescription;
  return {
    componentName: resetName ? DEFAULT_COMPONENT_NAME : state.componentName,
    description: resetDescription ? '' : state.description,
    autoName: null,
    autoDescription: null,
    selection: null,
  };
}

export function insertFormReducer(state: InsertFormState, action: InsertFormAction): InsertFormState {
  switch (action.type) {
    case 'editName':
      return { ...state, componentName: action.value };
    case 'editDescription':
      return { ...state, description: action.value };
    case 'chooseOpenUi':
      return chooseOpenUiEntry(state, action.entry, action.takenNames);
    case 'chooseReusables':
      return chooseReusablesEntry(state, action.entry, action.takenNames);
    case 'chooseLuce':
      return chooseLuceEntry(state, action.entry, action.takenNames);
    case 'clearSelection':
      return clearSelection(state);
  }
}
