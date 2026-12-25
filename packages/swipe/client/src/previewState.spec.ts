import { describe, expect, it } from 'bun:test';
import type { VersionPayload } from './redesignClient';
import {
  counterText,
  currentVersion,
  initialState,
  previewReducer,
  stripLabel,
  versionsShowing,
  type PreviewState,
} from './previewState';

function version(index: number, direction = `direction ${index}`): VersionPayload {
  return {
    index,
    code: `exports.Card = function Card() { return null; };`,
    source: `export function Card() { return null; }`,
    signature: '',
    name: 'Card',
    direction,
  };
}

function apply(state: PreviewState, ...actions: Parameters<typeof previewReducer>[1][]): PreviewState {
  return actions.reduce(previewReducer, state);
}

const started = previewReducer(initialState, { type: 'start' });

describe('preview state', () => {
  it('starts streaming with nothing selected', () => {
    expect(started.status).toBe('streaming');
    expect(started.versions).toEqual([]);
    expect(started.selected).toBe(-1);
    expect(currentVersion(started)).toBeNull();
    expect(counterText(started)).toBe('');
    expect(versionsShowing(started)).toBe(false);
  });

  it('reports versions as showing from the first version until discard', () => {
    const withVersion = previewReducer(started, {
      type: 'version',
      jobId: 'job-1',
      version: version(0),
      dropped: 0,
    });
    expect(versionsShowing(withVersion)).toBe(true);
    const kept = previewReducer(
      previewReducer(withVersion, { type: 'done', jobId: 'job-1', dropped: 0 }),
      { type: 'keepStart' },
    );
    expect(versionsShowing(kept)).toBe(true);
    expect(versionsShowing(previewReducer(kept, { type: 'discard' }))).toBe(false);
  });

  it('follows the newest version as versions arrive until the user moves', () => {
    const state = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0, 'Bold'), dropped: 0 },
      { type: 'version', jobId: 'job-1', version: version(1, 'Warm'), dropped: 1 },
    );
    expect(state.versions).toHaveLength(2);
    expect(state.selected).toBe(1);
    expect(state.jobId).toBe('job-1');
    expect(state.dropped).toBe(1);
    expect(currentVersion(state)?.direction).toBe('Warm');
    expect(counterText(state)).toBe('2 / 2');
  });

  it('counts a version dropped by the render probe without adding it', () => {
    const state = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 1 },
      { type: 'drop' },
    );
    expect(state.versions).toHaveLength(1);
    expect(state.dropped).toBe(2);
  });

  it('moves through versions and wraps around at both ends', () => {
    const loaded = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'version', jobId: 'job-1', version: version(1), dropped: 0 },
      { type: 'version', jobId: 'job-1', version: version(2), dropped: 0 },
      { type: 'done', jobId: 'job-1', dropped: 0 },
    );
    expect(loaded.status).toBe('ready');
    expect(loaded.selected).toBe(2);

    const next = previewReducer(loaded, { type: 'move', delta: 1 });
    expect(next.selected).toBe(0);
    expect(next.userMoved).toBe(true);
    expect(counterText(next)).toBe('1 / 3');

    const previous = previewReducer(next, { type: 'move', delta: -1 });
    expect(previous.selected).toBe(2);
  });

  it('stays on the version the user picked when more versions arrive', () => {
    const moved = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'version', jobId: 'job-1', version: version(1), dropped: 0 },
      { type: 'move', delta: -1 },
      { type: 'version', jobId: 'job-1', version: version(2), dropped: 0 },
    );
    expect(moved.selected).toBe(0);
    expect(moved.versions).toHaveLength(3);
  });

  it('keeps the chosen version and stores the diff', () => {
    const ready = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'done', jobId: 'job-1', dropped: 0 },
      { type: 'keepStart' },
    );
    expect(ready.status).toBe('keeping');
    const kept = previewReducer(ready, {
      type: 'keepDone',
      file: 'src/Card.tsx',
      diff: 'diff --git a/src/Card.tsx b/src/Card.tsx',
    });
    expect(kept.status).toBe('kept');
    expect(kept.kept).toEqual({ file: 'src/Card.tsx', diff: 'diff --git a/src/Card.tsx b/src/Card.tsx' });
    expect(previewReducer(kept, { type: 'move', delta: 1 }).selected).toBe(kept.selected);
    expect(previewReducer(kept, { type: 'done', jobId: 'job-1', dropped: 0 }).status).toBe('kept');
  });

  it('keeps showing the version being kept when another one arrives meanwhile', () => {
    const keeping = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0, 'Bold'), dropped: 0 },
      { type: 'keepStart' },
      { type: 'version', jobId: 'job-1', version: version(1, 'Warm'), dropped: 0 },
    );
    expect(keeping.status).toBe('keeping');
    expect(keeping.versions).toHaveLength(2);
    expect(currentVersion(keeping)?.direction).toBe('Bold');
  });

  it.each(['keeping', 'kept'] as const)('ignores a stream failure while %s', (status) => {
    const keeping = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'keepStart' },
    );
    const before =
      status === 'keeping'
        ? keeping
        : previewReducer(keeping, { type: 'keepDone', file: 'src/Card.tsx', diff: 'diff' });
    expect(before.status).toBe(status);
    expect(previewReducer(before, { type: 'streamError', error: 'server went away' })).toEqual(before);
  });

  it('still counts versions the render probe dropped after the server reports again', () => {
    const state = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 1 },
      { type: 'drop' },
      { type: 'version', jobId: 'job-1', version: version(2), dropped: 1 },
      { type: 'done', jobId: 'job-1', dropped: 1 },
    );
    expect(state.versions).toHaveLength(2);
    expect(state.dropped).toBe(2);
  });

  it('returns to ready with an error when keep is refused', () => {
    const ready = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'done', jobId: 'job-1', dropped: 0 },
      { type: 'keepStart' },
      { type: 'keepError', error: 'changed since the versions were made' },
    );
    expect(ready.status).toBe('ready');
    expect(ready.error).toContain('changed');
    expect(ready.selected).toBe(0);
  });

  it('clears everything on discard', () => {
    const discarded = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'done', jobId: 'job-1', dropped: 0 },
      { type: 'discard' },
    );
    expect(discarded).toEqual(initialState);
  });

  it('stores the plan and a clarifying question from the server', () => {
    const planned = previewReducer(started, { type: 'plan', plan: 'Make it warmer' });
    expect(planned.plan).toBe('Make it warmer');
    expect(planned.question).toBeNull();
    const questioned = previewReducer(planned, { type: 'question', question: 'Which part?' });
    expect(questioned.question).toBe('Which part?');
    expect(questioned.versions).toEqual([]);
    expect(questioned.status).toBe('ready');
  });

  it('labels the strip with the position and version name', () => {
    const state = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0, 'Bold and high-contrast'), dropped: 0 },
      { type: 'version', jobId: 'job-1', version: version(1, 'Warm and editorial'), dropped: 0 },
      { type: 'done', jobId: 'job-1', dropped: 0 },
    );
    expect(stripLabel(state)).toBe('2 of 2 · Warm and editorial');
    expect(stripLabel(previewReducer(state, { type: 'move', delta: 1 }))).toBe(
      '1 of 2 · Bold and high-contrast',
    );
    expect(stripLabel(started)).toBe('');
    expect(stripLabel(initialState)).toBe('');
  });

  it('shows each version its own name in any arrival order and after a new job', () => {
    const directions = ['Bold and high-contrast', 'Warm and editorial', 'Playful and compact', 'Minimal and premium'];
    const firstJob = directions.reduce<PreviewState>(
      (state, direction, index) =>
        previewReducer(state, {
          type: 'version',
          jobId: 'job-1',
          version: version(index, direction),
          dropped: 0,
        }),
      previewReducer(initialState, { type: 'start' }),
    );
    expect(
      firstJob.versions.map((_, index) =>
        stripLabel({ ...firstJob, selected: index }),
      ),
    ).toEqual([
      '1 of 4 · Bold and high-contrast',
      '2 of 4 · Warm and editorial',
      '3 of 4 · Playful and compact',
      '4 of 4 · Minimal and premium',
    ]);

    const secondJob = ['Minimal and premium', 'Playful and compact', 'Warm and editorial', 'Bold and high-contrast'].reduce<PreviewState>(
      (state, direction, index) =>
        previewReducer(state, {
          type: 'version',
          jobId: 'job-2',
          version: version(index, direction),
          dropped: 0,
        }),
      previewReducer(firstJob, { type: 'start' }),
    );
    expect(
      secondJob.versions.map((_, index) =>
        stripLabel({ ...secondJob, selected: index }),
      ),
    ).toEqual([
      '1 of 4 · Minimal and premium',
      '2 of 4 · Playful and compact',
      '3 of 4 · Warm and editorial',
      '4 of 4 · Bold and high-contrast',
    ]);
  });

  it('records a stream error and keeps arrived versions selectable', () => {
    const failed = apply(
      started,
      { type: 'version', jobId: 'job-1', version: version(0), dropped: 0 },
      { type: 'streamError', error: 'server went away' },
    );
    expect(failed.status).toBe('error');
    expect(failed.error).toBe('server went away');
    expect(failed.versions).toHaveLength(1);
  });
});

describe('kept token usage', () => {
  it('keeps token usage on the kept result', () => {
    let state = previewReducer(initialState, { type: 'start' });
    state = previewReducer(state, {
      type: 'keepDone',
      file: 'src/Card.tsx',
      diff: '',
      tokenUsage: { fromTheme: 5, total: 7 },
    });
    expect(state.kept?.tokenUsage).toEqual({ fromTheme: 5, total: 7 });
  });
});

describe('kept pull request line', () => {
  it('keeps the pull request outcome on the kept result', () => {
    let state = previewReducer(initialState, { type: 'start' });
    state = previewReducer(state, {
      type: 'keepDone',
      file: 'src/Card.tsx',
      diff: '',
      pullRequest: { ok: true, number: 12, url: 'https://github.com/acme/app/pull/12', branch: 'swipe/x' },
    });
    expect(state.kept?.pullRequest).toEqual({
      ok: true,
      number: 12,
      url: 'https://github.com/acme/app/pull/12',
      branch: 'swipe/x',
    });
  });
});

describe('kept home link', () => {
  it.each([
    { file: 'app/index.tsx', ok: true },
    { file: 'app/index.tsx', ok: false, reason: 'no app/index.tsx home route' },
  ])('keeps the link outcome %j on the kept result', (link) => {
    let state = previewReducer(initialState, { type: 'start' });
    state = previewReducer(state, { type: 'keepDone', file: 'app/weekly.tsx', diff: '', link });
    expect(state.kept?.link).toEqual(link);
  });

  it('leaves link off when the server sent none', () => {
    let state = previewReducer(initialState, { type: 'start' });
    state = previewReducer(state, { type: 'keepDone', file: 'app/weekly.tsx', diff: '' });
    expect(state.kept).toEqual({ file: 'app/weekly.tsx', diff: '' });
  });
});
