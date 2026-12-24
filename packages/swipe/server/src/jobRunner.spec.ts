import { describe, expect, it } from 'bun:test';
import { createJobRunner, runDirections, withRetryNote, type Candidate, type Retry } from './jobRunner';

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
    expect([...drops].sort(([, a], [, b]) => a.localeCompare(b))).toEqual([
      ['bad reply', 'one'],
      ['ask failed: offline', 'three'],
    ]);
  });
});

describe('runDirections retry', () => {
  type Ask = { direction: string; retry?: Retry };

  const accept = (reply: string, direction: string): Candidate<Version> =>
    reply.startsWith('bad') ? { ok: false, reason: `${reply} reason` } : { ok: true, version: { direction, text: reply } };

  function run(
    reply: (direction: string, attempt: number) => Promise<string>,
    options: { directions?: readonly string[]; question?: string } = {},
  ) {
    const directions = options.directions ?? DIRECTIONS;
    const asks: Ask[] = [];
    const drops: Array<[string, string]> = [];
    const runner = createJobRunner<Version>(directions.length);
    if (options.question) runner.setQuestion(options.question);
    runDirections(runner, {
      directions,
      ask: (direction, retry) => {
        asks.push(retry ? { direction, retry } : { direction });
        return reply(direction, asks.filter((ask) => ask.direction === direction).length);
      },
      accept,
      onDrop: (reason, direction) => drops.push([reason, direction]),
    });
    return { runner, asks, drops };
  }

  it('re-asks a rejected direction once with the rejection reason and keeps the corrected reply', async () => {
    const { runner, asks, drops } = run((direction, attempt) =>
      Promise.resolve(direction === 'two' && attempt === 1 ? 'bad first' : `${direction} ok`),
    );
    await runner.job.finished;
    expect(asks.filter((ask) => ask.direction === 'two')).toEqual([
      { direction: 'two' },
      { direction: 'two', retry: { reason: 'bad first reason' } },
    ]);
    expect(asks.filter((ask) => ask.retry)).toHaveLength(1);
    expect(drops).toEqual([]);
    const snapshot = runner.job.snapshot();
    expect(snapshot.dropped).toBe(0);
    expect(snapshot.done).toBe(true);
    expect(snapshot.versions.map((version) => version.index)).toEqual([0, 1, 2]);
    expect(snapshot.versions.find((version) => version.direction === 'two')?.text).toBe('two ok');
  });

  it('counts one drop with the final reason when the retry is rejected too', async () => {
    const { runner, asks, drops } = run((direction, attempt) =>
      Promise.resolve(direction === 'one' ? `bad attempt ${attempt}` : `${direction} ok`),
    );
    await runner.job.finished;
    expect(asks.filter((ask) => ask.direction === 'one')).toEqual([
      { direction: 'one' },
      { direction: 'one', retry: { reason: 'bad attempt 1 reason' } },
    ]);
    expect(drops).toEqual([['bad attempt 2 reason', 'one']]);
    expect(runner.job.snapshot()).toMatchObject({ dropped: 1, done: true });
    expect(runner.job.snapshot().versions.map((version) => version.index)).toEqual([0, 1]);
  });

  it('does not retry an ask that throws or times out', async () => {
    const { runner, asks, drops } = run((direction) =>
      direction === 'three' ? Promise.reject(new Error('timed out after 60000ms')) : Promise.resolve(`${direction} ok`),
    );
    await runner.job.finished;
    expect(asks.filter((ask) => ask.direction === 'three')).toEqual([{ direction: 'three' }]);
    expect(drops).toEqual([['ask failed: timed out after 60000ms', 'three']]);
    expect(runner.job.snapshot()).toMatchObject({ dropped: 1, done: true });
  });

  it('drops with the ask failure when the retry ask throws', async () => {
    const { runner, asks, drops } = run((direction, attempt) => {
      if (direction !== 'one') return Promise.resolve(`${direction} ok`);
      return attempt === 1 ? Promise.resolve('bad first') : Promise.reject(new Error('offline'));
    });
    await runner.job.finished;
    expect(asks.filter((ask) => ask.direction === 'one')).toHaveLength(2);
    expect(drops).toEqual([['ask failed: offline', 'one']]);
    expect(runner.job.snapshot()).toMatchObject({ dropped: 1, done: true });
  });

  it('does not retry once a question has replaced the versions', async () => {
    const question = 'Which part should change?';
    const { runner, asks, drops } = run(() => Promise.resolve('bad reply'), { directions: ['one'], question });
    await runner.job.finished;
    expect(asks).toEqual([{ direction: 'one' }]);
    expect(drops).toEqual([['bad reply reason', 'one']]);
    expect(runner.job.snapshot()).toMatchObject({ versions: [], dropped: 0, question, done: true });
  });
});

describe('withRetryNote', () => {
  const PROMPT = 'Build the card.';

  it('leaves a first ask unchanged', () => {
    expect(withRetryNote(PROMPT)).toBe(PROMPT);
  });

  it('appends the exact rejection reason and asks for the corrected file in the same format', () => {
    const reason = 'compile: Duplicate declaration "useRef"';
    expect(withRetryNote(PROMPT, { reason })).toBe(
      `${PROMPT}\n\nYour previous reply was rejected: ${reason}\nReturn the complete corrected file again in the same format, following every rule above.`,
    );
  });
});
