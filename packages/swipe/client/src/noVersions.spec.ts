import { describe, expect, it } from 'bun:test';
import { noVersionsReason, noVersionsText } from './noVersions';
import { initialState, previewReducer, type PreviewState } from './previewState';
import { streamRedesign, type JobSnapshot, type VersionPayload } from './redesignClient';
import { streamAppJob } from './appClient';

const REASON = 'The model did not answer within 90 seconds.';
const JOB = 'job-1';
const VERSION: VersionPayload = {
  index: 0,
  code: '',
  source: '',
  signature: '',
  name: 'Card',
  direction: 'Bold',
};

const started = previewReducer(initialState, { type: 'start' });
const finish = (state: PreviewState, failureReason?: string) =>
  previewReducer(state, { type: 'done', jobId: JOB, dropped: 4, failureReason });

describe('noVersionsReason', () => {
  it('is the reason the server gave when nothing came back', () => {
    expect(noVersionsReason(finish(started, REASON))).toBe(REASON);
  });

  it('is nothing for a server that gives no reason', () => {
    expect(noVersionsReason(finish(started))).toBeNull();
    expect(noVersionsReason(finish(started, ''))).toBeNull();
  });

  it('is nothing while versions are on the way, once one is ready, or after a question', () => {
    const withVersion = previewReducer(started, { type: 'version', jobId: JOB, version: VERSION, dropped: 0 });
    const asked = previewReducer(started, { type: 'question', question: 'Which part?' });
    expect(noVersionsReason(started)).toBeNull();
    expect(noVersionsReason(finish(withVersion, REASON))).toBeNull();
    expect(noVersionsReason(finish(asked, REASON))).toBeNull();
  });

  it('is forgotten when the next request starts', () => {
    const again = previewReducer(finish(started, REASON), { type: 'start' });
    expect(noVersionsReason(finish(again))).toBeNull();
  });
});

describe('noVersionsText', () => {
  it('gives the reason in place of the general advice', () => {
    expect(noVersionsText('screens', finish(started, REASON))).toBe(`No usable screens came back. ${REASON}`);
  });

  it('keeps the general advice without a reason', () => {
    expect(noVersionsText('versions', finish(started))).toBe(
      'No usable versions came back. Try again or change the description.',
    );
  });
});

describe('the reason in a job stream', () => {
  const serving = (snapshot: JobSnapshot) =>
    (async (_url: string | URL | Request, init?: RequestInit) =>
      new Response(JSON.stringify(init?.method === 'POST' ? { jobId: JOB } : snapshot))) as unknown as typeof fetch;
  const redesign = (fetchFn: typeof fetch) =>
    streamRedesign(
      {
        serverUrl: 'http://127.0.0.1:4318',
        componentId: 'Card.tsx#Card',
        relativeFile: 'Card.tsx',
        name: 'Card',
        signature: '',
        allowedImports: [],
        complaint: 'calmer',
      },
      { fetchFn },
    );
  const app = (fetchFn: typeof fetch) =>
    streamAppJob(
      { serverUrl: 'http://127.0.0.1:4318', payload: { kind: 'theme', relativeFile: 'src/theme.ts' } },
      { fetchFn },
    );
  const EMPTY: JobSnapshot = { versions: [], dropped: 4, done: true, plan: null, question: null };

  it.each([
    ['a redesign', redesign],
    ['an app job', app],
  ])('reaches the done event of %s', async (_name, stream) => {
    const events = await Array.fromAsync(stream(serving({ ...EMPTY, failureReason: REASON })));
    expect(events).toEqual([{ type: 'done', jobId: JOB, readyCount: 0, dropped: 4, failureReason: REASON }]);
  });

  it.each([
    ['a redesign', redesign],
    ['an app job', app],
  ])('is absent from the done event of %s when the server sends none', async (_name, stream) => {
    const [done] = await Array.fromAsync(stream(serving(EMPTY)));
    expect(done).toEqual({ type: 'done', jobId: JOB, readyCount: 0, dropped: 4 });
    expect(done).not.toHaveProperty('failureReason');
  });
});
