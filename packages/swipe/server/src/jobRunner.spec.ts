import { describe, expect, it } from 'bun:test';
import { createJobRunner, runDirections, type Candidate } from './jobRunner';

type Version = { index: number; direction: string; text: string };

const DIRECTIONS = ['one', 'two', 'three'] as const;
const LONG_WAIT_MS = 5_000;
const SHORT_WAIT_MS = 10;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createJobRunner', () => {
  it('indexes versions in arrival order and finishes when every pending task settles', async () => {
    const runner = createJobRunner<Version>(2);
    runner.addVersion({ direction: 'a', text: 'first' });
    runner.settle();
    expect(runner.job.snapshot()).toEqual({
      versions: [{ index: 0, direction: 'a', text: 'first' }],
      dropped: 0,
      done: false,
      plan: null,
      question: null,
    });
    runner.drop();
    runner.settle();
    await runner.job.finished;
    expect(runner.job.snapshot()).toMatchObject({ dropped: 1, done: true });
  });

  it('is done immediately when nothing is pending', async () => {
    const runner = createJobRunner<Version>(0);
    await runner.job.finished;
    expect(runner.job.snapshot().done).toBe(true);
    expect((await runner.job.waitForVersions(0, LONG_WAIT_MS)).done).toBe(true);
  });

  it('wakes a waiter when a version arrives and times out with the current snapshot', async () => {
    const runner = createJobRunner<Version>(1);
    const timedOut = await runner.job.waitForVersions(0, SHORT_WAIT_MS);
    expect(timedOut).toMatchObject({ versions: [], done: false });
    const waiting = runner.job.waitForVersions(0, LONG_WAIT_MS);
    runner.addVersion({ direction: 'a', text: 'x' });
    runner.settle();
    expect((await waiting).versions).toHaveLength(1);
    const already = await runner.job.waitForVersions(0, LONG_WAIT_MS);
    expect(already.versions).toHaveLength(1);
  });

  it('delivers a plan once to a waiter even before any version arrives', async () => {
    const runner = createJobRunner<Version>(2);
    const waiting = runner.job.waitForVersions(0, LONG_WAIT_MS);
    runner.setPlan('Make it bolder');
    runner.settle();
    expect((await waiting).plan).toBe('Make it bolder');
    const next = await runner.job.waitForVersions(0, SHORT_WAIT_MS);
    expect(next).toMatchObject({ plan: 'Make it bolder', done: false });
  });

  it('clears versions on a question and ignores later versions and drops', () => {
    const runner = createJobRunner<Version>(3);
    runner.addVersion({ direction: 'a', text: 'early' });
    runner.setQuestion('Which part?');
    runner.addVersion({ direction: 'b', text: 'late' });
    runner.drop();
    expect(runner.job.snapshot()).toMatchObject({ versions: [], dropped: 0, question: 'Which part?', plan: null });
  });
});

describe('runDirections', () => {
  it('asks once per direction, keeps accepted replies and counts rejected or failed ones with reasons', async () => {
    const replies = new Map(DIRECTIONS.map((direction) => [direction, deferred<string>()]));
    const asked: string[] = [];
    const drops: Array<[string, string]> = [];
    const runner = createJobRunner<Version>(DIRECTIONS.length);
    runDirections(runner, {
      directions: DIRECTIONS,
      ask: (direction) => {
        asked.push(direction);
        return replies.get(direction as (typeof DIRECTIONS)[number])!.promise;
      },
      accept: async (reply, direction): Promise<Candidate<Version>> =>
        reply === 'bad' ? { ok: false, reason: 'bad reply' } : { ok: true, version: { direction, text: reply } },
      onDrop: (reason, direction) => drops.push([reason, direction]),
    });
    expect(asked).toEqual([...DIRECTIONS]);
    replies.get('two')!.resolve('good');
    replies.get('one')!.resolve('bad');
    replies.get('three')!.reject(new Error('offline'));
    await runner.job.finished;
    expect(runner.job.snapshot()).toEqual({
      versions: [{ index: 0, direction: 'two', text: 'good' }],
      dropped: 2,
      done: true,
      plan: null,
      question: null,
    });
    expect(drops.toSorted(([, a], [, b]) => a.localeCompare(b))).toEqual([
      ['bad reply', 'one'],
      ['ask failed: offline', 'three'],
    ]);
  });
});
