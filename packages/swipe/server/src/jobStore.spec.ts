import { describe, expect, it } from 'bun:test';
import type { JobEntry } from './http';
import { createJobRunner } from './jobRunner';
import { JobStore } from './jobStore';
import type { RedesignRequest, VersionEvent } from './redesign';

const MINUTE_MS = 60_000;
const MAX_FINISHED = 2;
const MAX_IDLE_MS = 10 * MINUTE_MS;

function setup() {
  const clock = { now: 0 };
  const store = new JobStore({ maxFinished: MAX_FINISHED, maxIdleMs: MAX_IDLE_MS, now: () => clock.now });
  const add = (id: string): { finish: () => Promise<void> } => {
    const runner = createJobRunner<VersionEvent>(1);
    const entry: JobEntry = {
      kind: 'component',
      job: runner.job,
      request: {} as RedesignRequest,
      target: `/app/${id}.tsx`,
      source: id,
    };
    store.set(id, entry);
    return {
      finish: async () => {
        runner.settle();
        await runner.job.finished;
      },
    };
  };
  const addFinished = async (id: string) => add(id).finish();
  return { clock, store, add, addFinished };
}

describe('JobStore', () => {
  it('keeps every finished job that is still within the idle time', async () => {
    const { clock, store, addFinished } = setup();
    for (const id of ['a', 'b', 'c', 'd']) await addFinished(id);
    clock.now = MAX_IDLE_MS - 1;
    await addFinished('e');
    expect([...store.keys()]).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('drops idle finished jobs beyond the most recent ones', async () => {
    const { clock, store, addFinished } = setup();
    for (const id of ['a', 'b', 'c', 'd']) await addFinished(id);
    clock.now = MAX_IDLE_MS;
    await addFinished('e');
    expect([...store.keys()]).toEqual(['d', 'e']);
    expect(store.get('a')).toBeUndefined();
  });

  it('keeps the most recent finished jobs however old they are', async () => {
    const { clock, store, add, addFinished } = setup();
    await addFinished('a');
    await addFinished('b');
    clock.now = 100 * MAX_IDLE_MS;
    add('running');
    expect([...store.keys()]).toEqual(['a', 'b', 'running']);
  });

  it('drops idle finished jobs as soon as a new job starts', async () => {
    const { clock, store, add, addFinished } = setup();
    for (const id of ['a', 'b', 'c']) await addFinished(id);
    clock.now = MAX_IDLE_MS;
    add('running');
    expect([...store.keys()]).toEqual(['b', 'c', 'running']);
  });

  it('never drops a job in progress', async () => {
    const { clock, store, add, addFinished } = setup();
    const slow = add('slow');
    for (const id of ['a', 'b', 'c']) await addFinished(id);
    clock.now = 100 * MAX_IDLE_MS;
    await addFinished('d');
    expect([...store.keys()]).toEqual(['slow', 'c', 'd']);

    await slow.finish();
    await addFinished('e');
    expect(store.has('slow')).toBe(true);
  });

  it('keeps a finished job that is still being read', async () => {
    const { clock, store, addFinished } = setup();
    for (const id of ['viewed', 'b', 'c']) await addFinished(id);
    clock.now = MAX_IDLE_MS - 1;
    expect(store.get('viewed')?.kind).toBe('component');
    clock.now = MAX_IDLE_MS;
    await addFinished('d');
    expect([...store.keys()].sort()).toEqual(['d', 'viewed']);
  });
});
