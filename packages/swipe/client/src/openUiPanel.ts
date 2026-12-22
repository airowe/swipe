import {
  componentNameFromTitle,
  type OpenUiSearchEntry,
  type OpenUiSearchInput,
} from './openUiClient';

export const DEFAULT_COMPONENT_NAME = 'NewComponent';
export const MAX_AUTO_DESCRIPTION_CHARS = 1000;
export const MAX_TAGS_SHOWN = 3;
export const MAX_OPENUI_RESULTS = 24;

const TAG_SEPARATOR = ' · ';

export type OpenUiSelection = { id: string; title: string; app: string };

export type InsertFormState = {
  componentName: string;
  description: string;
  autoName: string | null;
  autoDescription: string | null;
  selection: OpenUiSelection | null;
};

export type InsertFormAction =
  | { type: 'editName'; value: string }
  | { type: 'editDescription'; value: string }
  | { type: 'chooseOpenUi'; entry: OpenUiSearchEntry }
  | { type: 'clearOpenUi' };

export type OpenUiPayload = { openUi?: { id: string } };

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

export function openUiChipLabel(selection: OpenUiSelection): string {
  return `Open UI: ${selection.title} — ${selection.app}`;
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

export function openUiPayload(selection: OpenUiSelection | null): OpenUiPayload {
  return selection ? { openUi: { id: selection.id } } : {};
}

function chooseEntry(state: InsertFormState, entry: OpenUiSearchEntry): InsertFormState {
  const fillName = shouldAutofillName(state.componentName, state.autoName);
  const fillDescription = shouldAutofillDescription(state.description, state.autoDescription);
  const name = componentNameFromTitle(entry.title);
  const description = openUiDescription(entry);
  return {
    componentName: fillName ? name : state.componentName,
    description: fillDescription ? description : state.description,
    autoName: fillName ? name : null,
    autoDescription: fillDescription ? description : null,
    selection: { id: entry.id, title: entry.title, app: entry.app },
  };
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
      return chooseEntry(state, action.entry);
    case 'clearOpenUi':
      return clearSelection(state);
  }
}
