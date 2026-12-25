import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { announcements, reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';
import { useAnnounce, usePreviewAnnouncements, useSearchAnnouncements } from './announce';
import { initialState, previewReducer, type PreviewAction, type PreviewState } from './previewState';

mock.module('react-native', () => reactNativeStub);

const version = (index: number, direction: string) => ({ index, code: '', source: '', signature: '', name: 'Card', direction });
const arrived = (index: number, direction: string): PreviewAction => ({
  type: 'version',
  jobId: 'job-1',
  version: version(index, direction),
  dropped: 0,
});
const done = (failureReason?: string): PreviewAction => ({ type: 'done', jobId: 'job-1', dropped: 0, failureReason });
const kept = (extra: object = {}): PreviewAction => ({ type: 'keepDone', file: 'src/Card.tsx', diff: '', ...extra });

beforeEach(() => {
  announcements.length = 0;
});

afterEach(() => {
  announcements.length = 0;
});

describe('useAnnounce', () => {
  it('speaks text once when it appears and again after it went away', () => {
    let text: string | null = null;
    const hook = renderHook(() => useAnnounce(text));
    for (const next of ['Offline', 'Offline', null, 'Offline']) {
      text = next;
      hook.rerender();
    }
    expect(announcements).toEqual(['Offline', 'Offline']);
  });
});

describe('usePreviewAnnouncements', () => {
  function speak(actions: PreviewAction[]): string[] {
    let state: PreviewState = initialState;
    const hook = renderHook(() => usePreviewAnnouncements(state, 'versions'));
    for (const action of actions) {
      state = previewReducer(state, action);
      hook.rerender();
    }
    return [...announcements];
  }

  it('stays quiet while nothing has been asked for', () => {
    expect(speak([])).toEqual([]);
  });

  it('follows a request from start to keep', () => {
    const spoken = speak([
      { type: 'start' },
      arrived(0, 'Calm'),
      arrived(1, 'Bold'),
      done(),
      { type: 'move', delta: 1 },
      { type: 'keepStart' },
      kept(),
    ]);
    expect(spoken).toEqual([
      'Making four versions…',
      'Version 1 of 1, Calm',
      'Version 2 of 2, Bold',
      '2 versions ready',
      'Version 1 of 2, Calm',
      'Saving…',
      'Kept src/Card.tsx',
    ]);
  });

  it.each([
    { name: 'the server fails', end: { type: 'streamError', error: 'Model failed' }, says: 'Model failed' },
    { name: 'nothing usable came back', end: done('Out of credit.'), says: 'No usable versions came back. Out of credit.' },
    { name: 'the model asks back', end: { type: 'question', question: 'Which colour?' }, says: 'Which colour?' },
  ] satisfies { name: string; end: PreviewAction; says: string }[])('gives the reason when $name', ({ end, says }) => {
    expect(speak([{ type: 'start' }, end])).toEqual(['Making four versions…', says]);
  });

  it('gives the reason when a keep fails', () => {
    const spoken = speak([{ type: 'start' }, arrived(0, 'Calm'), done(), { type: 'keepStart' }, { type: 'keepError', error: 'File changed' }]);
    expect(spoken.at(-1)).toBe('File changed');
  });

  it.each([
    { extra: { files: ['a.tsx', 'b.tsx'] }, says: 'Kept 2 files' },
    { extra: { pullRequest: { ok: true, number: 7, url: '' } }, says: 'Kept src/Card.tsx. Added to pull request #7' },
    { extra: { pullRequest: { ok: false, error: 'No remote' } }, says: 'Kept src/Card.tsx. No remote' },
  ])('says what a keep wrote: $says', ({ extra, says }) => {
    expect(speak([{ type: 'start' }, arrived(0, 'Calm'), { type: 'keepStart' }, kept(extra)]).at(-1)).toBe(says);
  });
});

describe('useSearchAnnouncements', () => {
  it.each([
    { results: ['a', 'b'], error: null, says: ['2 results'] },
    { results: ['a'], error: null, says: ['1 result'] },
    { results: [], error: null, says: ['No Luce components matched that search.'] },
    { results: null, error: 'Offline', says: ['Offline'] },
    { results: null, error: null, says: [] },
  ])('speaks $says', ({ results, error, says }) => {
    renderHook(() => useSearchAnnouncements(results, error, 'No Luce components matched that search.'));
    expect(announcements).toEqual([...says]);
  });
});
