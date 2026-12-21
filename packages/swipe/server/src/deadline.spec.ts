import { describe, expect, it } from 'bun:test';
import { withDeadline } from './deadline';

const SHORT_MS = 20;
const LONG_MS = 5_000;

class TimedOut extends Error {}

const never = () => new Promise<never>(() => {});

describe('withDeadline', () => {
  it('returns the result when the work finishes in time', async () => {
    expect(await withDeadline(LONG_MS, async () => 'done', () => new TimedOut())).toBe('done');
  });

  it('passes on an error the work throws in time', async () => {
    const failure = new Error('boom');
    await expect(withDeadline(LONG_MS, async () => Promise.reject(failure), () => new TimedOut())).rejects.toBe(failure);
  });

  it('rejects with the timeout error and aborts the signal when the work never settles', async () => {
    let seen: AbortSignal | undefined;
    const attempt = withDeadline(
      SHORT_MS,
      (signal) => {
        seen = signal;
        return never();
      },
      () => new TimedOut('too slow'),
    );

    await expect(attempt).rejects.toBeInstanceOf(TimedOut);
    expect(seen?.aborted).toBe(true);
  });

  it('leaves the signal alone when the work finishes in time', async () => {
    let seen: AbortSignal | undefined;
    await withDeadline(
      SHORT_MS,
      async (signal) => {
        seen = signal;
      },
      () => new TimedOut(),
    );
    await new Promise((resolve) => setTimeout(resolve, SHORT_MS * 2));
    expect(seen?.aborted).toBe(false);
  });
});
