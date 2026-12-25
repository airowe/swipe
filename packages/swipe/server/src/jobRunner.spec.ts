import { describe, expect, it } from 'bun:test';
import { createJobRunner, jobLogHooks, runDirections, withRetryNote, type Candidate, type Retry, type RetryEvent } from './jobRunner';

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
    const next = runner.job.waitForVersions(0, LONG_WAIT_MS);
    runner.addVersion({ direction: 'a', text: 'x' });
    runner.settle();
    expect(await next).toMatchObject({ plan: 'Make it bolder', versions: [{ text: 'x' }] });
  });

  it('clears versions on a question and ignores later versions and drops', () => {
    const runner = createJobRunner<Version>(3);
    runner.addVersion({ direction: 'a', text: 'early' });
    runner.setPlan('Make it bolder');
    const before = runner.job.snapshot();
    runner.setQuestion('Which part?');
    runner.addVersion({ direction: 'b', text: 'late' });
    runner.drop();
    expect(runner.job.snapshot()).toMatchObject({ versions: [], dropped: 0, question: 'Which part?', plan: null });
    expect(before.versions).toHaveLength(1);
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
    const retries: Array<[RetryEvent, string]> = [];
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
      onRetry: (event, direction) => retries.push([event, direction]),
    });
    return { runner, asks, drops, retries };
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
    const { runner, asks, drops, retries } = run(() => Promise.resolve('bad reply'), { directions: ['one'], question });
    await runner.job.finished;
    expect(retries).toEqual([]);
    expect(asks).toEqual([{ direction: 'one' }]);
    expect(drops).toEqual([['bad reply reason', 'one']]);
    expect(runner.job.snapshot()).toMatchObject({ versions: [], dropped: 0, question, done: true });
  });
});

describe('runDirections retry events', () => {
  const REASON = 'bad first reason';

  it.each([
    ['accepted', () => Promise.resolve('fixed'), { type: 'accepted' }],
    ['rejected again', () => Promise.resolve('bad second'), { type: 'dropped', reason: 'bad second reason' }],
    ['a failed ask', () => Promise.reject(new Error('offline')), { type: 'dropped', reason: 'ask failed: offline' }],
  ] as Array<[string, () => Promise<string>, RetryEvent]>)(
    'reports the second ask with the first reason, then its one outcome: %s',
    async (_name, second, outcome) => {
      const retries: Array<[RetryEvent, string]> = [];
      const runner = createJobRunner<Version>(1);
      let asks = 0;
      runDirections(runner, {
        directions: ['one'],
        ask: () => {
          asks += 1;
          return asks === 1 ? Promise.resolve('bad first') : second();
        },
        accept: (reply, direction): Candidate<Version> =>
          reply.startsWith('bad')
            ? { ok: false, reason: `${reply} reason` }
            : { ok: true, version: { direction, text: reply } },
        onRetry: (event, direction) => retries.push([event, direction]),
      });
      await runner.job.finished;
      expect(asks).toBe(2);
      expect(retries).toEqual([
        [{ type: 'asked', reason: REASON }, 'one'],
        [outcome, 'one'],
      ]);
    },
  );

  it('finishes the job without an unhandled rejection when a hook throws', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const runner = createJobRunner<Version>(1);
      runDirections(runner, {
        directions: ['one'],
        ask: () => Promise.reject(new Error('offline')),
        accept: (reply, direction): Candidate<Version> => ({ ok: true, version: { direction, text: reply } }),
        onDrop: () => {
          throw new Error('log stream closed');
        },
      });
      await runner.job.finished;
      await new Promise((resolve) => setTimeout(resolve, SHORT_WAIT_MS));
      expect(runner.job.snapshot()).toMatchObject({ dropped: 1, done: true });
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('reports nothing for a direction that was asked only once', async () => {
    const retries: RetryEvent[] = [];
    const runner = createJobRunner<Version>(2);
    runDirections(runner, {
      directions: ['one', 'two'],
      ask: (direction) => (direction === 'one' ? Promise.resolve('good') : Promise.reject(new Error('offline'))),
      accept: (reply, direction): Candidate<Version> => ({ ok: true, version: { direction, text: reply } }),
      onRetry: (event) => retries.push(event),
    });
    await runner.job.finished;
    expect(runner.job.snapshot()).toMatchObject({ dropped: 1, done: true });
    expect(retries).toEqual([]);
  });
});

describe('the failure reason in a snapshot', () => {
  type Reply = string | Error;

  const NOT_ALLOWED = 'import not allowed: expo-blur';
  const NOT_ALLOWED_TEXT = 'A version used a module that is not allowed: expo-blur.';
  const TIMED_OUT = new Error('claude timed out after 90000ms');
  const TIMED_OUT_TEXT = 'The model did not answer within 90 seconds.';

  function start(replies: Record<string, Promise<Reply>>, question?: string) {
    const directions = Object.keys(replies);
    const runner = createJobRunner<Version>(directions.length);
    if (question) runner.setQuestion(question);
    runDirections(runner, {
      directions,
      ask: async (direction) => {
        const reply = await replies[direction];
        if (reply instanceof Error) throw reply;
        return reply;
      },
      accept: (reply, direction): Candidate<Version> =>
        reply === 'good' ? { ok: true, version: { direction, text: reply } } : { ok: false, reason: reply },
    });
    return runner.job;
  }

  async function finished(replies: Record<string, Reply>, question?: string) {
    const job = start(
      Object.fromEntries(Object.entries(replies).map(([direction, reply]) => [direction, Promise.resolve(reply)])),
      question,
    );
    await job.finished;
    return job.snapshot();
  }

  it('says why when every version was rejected', async () => {
    expect(await finished({ one: NOT_ALLOWED })).toMatchObject({ dropped: 1, failureReason: NOT_ALLOWED_TEXT });
  });

  it('gives the last reason when versions were rejected for different ones', async () => {
    const last = deferred<Reply>();
    const job = start({ one: last.promise, two: Promise.resolve('reply was empty') });
    await Bun.sleep(SHORT_WAIT_MS);
    last.resolve(NOT_ALLOWED);
    await job.finished;
    expect(job.snapshot().failureReason).toBe(NOT_ALLOWED_TEXT);
  });

  it.each(['the failed ask first', 'the failed ask last'])('prefers a failed ask over a rejected version: %s', async (order) => {
    const last = deferred<Reply>();
    const [early, late] = order.endsWith('first') ? [TIMED_OUT, NOT_ALLOWED] : [NOT_ALLOWED, TIMED_OUT];
    const job = start({ one: Promise.resolve(early), two: last.promise });
    await Bun.sleep(SHORT_WAIT_MS);
    last.resolve(late);
    await job.finished;
    expect(job.snapshot().failureReason).toBe(TIMED_OUT_TEXT);
  });

  it('hands the reason to a client that was waiting', async () => {
    const reply = deferred<Reply>();
    const waiting = start({ one: reply.promise }).waitForVersions(0, LONG_WAIT_MS);
    reply.resolve(TIMED_OUT);
    expect(await waiting).toMatchObject({ done: true, failureReason: TIMED_OUT_TEXT });
  });

  it('leaves the field out when a version came back, or a question replaced them', async () => {
    expect(await finished({ one: NOT_ALLOWED, two: 'good' })).not.toHaveProperty('failureReason');
    expect(await finished({ one: TIMED_OUT }, 'Which part?')).not.toHaveProperty('failureReason');
  });

  it('leaves the field out while versions can still arrive', async () => {
    const job = start({ one: Promise.resolve(TIMED_OUT), two: deferred<Reply>().promise });
    await Bun.sleep(SHORT_WAIT_MS);
    expect(job.snapshot()).toMatchObject({ dropped: 1, done: false });
    expect(job.snapshot()).not.toHaveProperty('failureReason');
  });
});

describe('jobLogHooks', () => {
  const DIRECTION = 'Warm and editorial';
  const CODE_FRAME = 'compile: Unexpected token (3:4)\n\n  1 | import\n> 3 |   ^';

  it('writes one line per retry event and keeps a code frame out of it', () => {
    const lines: string[] = [];
    const hooks = jobLogHooks((line) => lines.push(line), 'redesign');
    hooks.onRetry({ type: 'asked', reason: CODE_FRAME }, DIRECTION);
    hooks.onRetry({ type: 'accepted' }, DIRECTION);
    hooks.onRetry({ type: 'dropped', reason: CODE_FRAME }, DIRECTION);
    expect(lines).toEqual([
      '[swipe] redesign asked again (Warm and editorial): compile: Unexpected token (3:4)',
      '[swipe] redesign retry accepted (Warm and editorial)',
      '[swipe] redesign retry dropped (Warm and editorial): compile: Unexpected token (3:4)',
    ]);
  });

  it('keeps the dropped-candidate line as it was', () => {
    const lines: string[] = [];
    jobLogHooks((line) => lines.push(line), 'app').onDrop('bad reply');
    expect(lines).toEqual(['[swipe] app candidate dropped: bad reply']);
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
