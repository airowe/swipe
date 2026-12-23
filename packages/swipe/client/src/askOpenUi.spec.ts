import { describe, expect, it } from 'bun:test';
import { askOpenUiChip, askOpenUiPayload, askOpenUiReducer } from './askOpenUi';
import type { OpenUiSearchEntry } from './openUiClient';
import type { OpenUiSelection } from './openUiPanel';

const ENTRY: OpenUiSearchEntry = {
  id: '119',
  title: 'Sheet Picker',
  app: 'Maps',
  category: 'Sheets',
  tags: ['sheet'],
  description: 'A bottom sheet picker',
  previewUri: 'data:image/png;base64,cHJldmlldw==',
};
const OTHER: OpenUiSearchEntry = {
  id: '007',
  title: 'Swipe To Archive',
  app: 'Mail',
  category: null,
  tags: [],
  description: '',
};
const SELECTION: OpenUiSelection = { source: 'openUi', id: '119', title: 'Sheet Picker', app: 'Maps' };
const OTHER_SELECTION: OpenUiSelection = { source: 'openUi', id: '007', title: 'Swipe To Archive', app: 'Mail' };

describe('askOpenUiReducer', () => {
  it.each([
    ['nothing chosen', null],
    ['another snippet chosen', OTHER_SELECTION],
  ])('chooses a snippet when %s', (_label, state) => {
    expect(askOpenUiReducer(state, { type: 'choose', entry: ENTRY })).toEqual(SELECTION);
  });

  it('keeps only the id, title and app of the picked entry', () => {
    expect(askOpenUiReducer(null, { type: 'choose', entry: OTHER })).toEqual(OTHER_SELECTION);
  });

  it.each([
    ['a chosen snippet', SELECTION],
    ['nothing chosen', null],
  ])('removes %s', (_label, state) => {
    expect(askOpenUiReducer(state, { type: 'remove' })).toBeNull();
  });
});

describe('askOpenUiChip', () => {
  it('labels the chip with the title and app', () => {
    expect(askOpenUiChip(SELECTION)).toBe('Open UI: Sheet Picker — Maps');
  });

  it('shows no chip without a selection', () => {
    expect(askOpenUiChip(null)).toBeNull();
  });
});

describe('askOpenUiPayload', () => {
  it('sends only the snippet id', () => {
    expect(askOpenUiPayload(SELECTION)).toEqual({ openUi: { id: '119' } });
  });

  it('omits the field without a selection', () => {
    const payload = askOpenUiPayload(null);
    expect(payload).toEqual({});
    expect('openUi' in payload).toBe(false);
  });

  it('omits the field once the chip is removed', () => {
    const chosen = askOpenUiReducer(null, { type: 'choose', entry: ENTRY });
    expect(askOpenUiPayload(chosen)).toEqual({ openUi: { id: '119' } });
    expect(askOpenUiPayload(askOpenUiReducer(chosen, { type: 'remove' }))).toEqual({});
  });
});
