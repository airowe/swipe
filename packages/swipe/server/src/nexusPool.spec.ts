import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, jest } from 'bun:test';
import { askFailureReason } from './failureReason';
import { askNexus, createNexusPool, DEFAULT_ASK_TIMEOUT_MS, nexusStreamArgs } from './nexus';

type FakeChild = EventEmitter & {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  kill: () => void;
};

afterEach(() => {
  jest.useRealTimers();
});

function fakeClaudeSpawn(options: { warmupDelayMs?: number } = {}) {
  const children: FakeChild[] = [];
  let kills = 0;
  const spawnFn = ((_command: string, args: string[]) => {
    const child = new EventEmitter() as FakeChild;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {
      kills += 1;
    };
    let buffer = '';
    child.stdin.on('data', (chunk) => {
      buffer += chunk.toString();
      let index: number;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        const message = JSON.parse(line) as { message: { content: Array<{ text: string }> } };
        const text = message.message.content[0].text;
        const reply = text === 'Reply with OK' ? 'OK' : `result for ${text}`;
        const model = text === 'Reply with OK' ? 'warmup-model' : 'deepseek-v4p1-flash-1214-ultrafast';
        const write = () => {
          child.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init' })}\n`);
          child.stdout.write(`${JSON.stringify({ type: 'assistant', message: { model, content: [] } })}\n`);
          child.stdout.write(`${JSON.stringify({ type: 'result', result: reply })}\n`);
        };
        const delay = text === 'Reply with OK' ? (options.warmupDelayMs ?? 0) : 0;
        if (delay > 0) setTimeout(write, delay);
        else write();
      }
    });
    children.push(child);
    void args;
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
  return { spawnFn, children, kills: () => kills };
}

describe('nexusStreamArgs', () => {
  it('runs claude in persistent stream-json mode on auto with no tools', () => {
    const args = nexusStreamArgs();
    expect(args).toContain('-p');
    expect(args).toContain('auto');
    expect(args).toContain('stream-json');
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
  });
});

describe('createNexusPool', () => {
  it('warms workers on start and answers a request from an idle worker', async () => {
    const fake = fakeClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 2, spawnFn: fake.spawnFn });
    await pool.ready();
    expect(fake.children).toHaveLength(2);
    const reply = await pool.ask('make it pop');
    expect(reply).toBe('result for make it pop');
    pool.close();
  });

  it('sends an attached image as an image block in the user message', async () => {
    const fake = fakeClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn: fake.spawnFn });
    await pool.ready();
    const written: string[] = [];
    const child = fake.children[fake.children.length - 1];
    child.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()));
    await pool.ask('describe this', 'plan', { base64: 'aGVsbG8=', mimeType: 'image/jpeg' });
    const message = written
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { message: { content: unknown[] } })[0];
    expect(message.message.content).toEqual([
      { type: 'text', text: 'describe this' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'aGVsbG8=' } },
    ]);
    pool.close();
  });

  it('logs worker wait, Nexus response time and the answering model for each ask', async () => {
    const fake = fakeClaudeSpawn();
    const lines: string[] = [];
    const times = [0, 0, 1000, 1300, 2800];
    const pool = createNexusPool({
      cwd: '/project',
      size: 1,
      spawnFn: fake.spawnFn,
      log: (line) => lines.push(line),
      now: () => times.shift() ?? 0,
    });
    await pool.ready();
    await pool.ask('make it pop', 'Bold and high-contrast');
    const request = lines.find((line) => line.includes('Bold and high-contrast'));
    expect(request).toContain('wait=300ms');
    expect(request).toContain('response=1500ms');
    expect(request).toContain('model=deepseek-v4p1-flash-1214-ultrafast');
    pool.close();
  });

  it('logs how long each worker took to warm up', async () => {
    const fake = fakeClaudeSpawn();
    const lines: string[] = [];
    const times = [500, 1750];
    const pool = createNexusPool({
      cwd: '/project',
      size: 1,
      spawnFn: fake.spawnFn,
      log: (line) => lines.push(line),
      now: () => times.shift() ?? 0,
    });
    await pool.ready();
    expect(lines.some((line) => line.includes('warm') && line.includes('1250ms'))).toBe(true);
    pool.close();
  });

  it('reports how many workers are warm', async () => {
    const fake = fakeClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 8, spawnFn: fake.spawnFn });
    expect(pool.status()).toEqual({ warm: 0, total: 8 });
    await pool.ready();
    expect(pool.status()).toEqual({ warm: 8, total: 8 });
    pool.close();
  });

  it('keeps spare warm workers so a second burst does not wait for replacements', async () => {
    const warmupDelayMs = 40;
    const fake = fakeClaudeSpawn({ warmupDelayMs });
    jest.useFakeTimers();
    const lines: string[] = [];
    const pool = createNexusPool({
      cwd: '/project',
      size: 8,
      spawnFn: fake.spawnFn,
      log: (line) => lines.push(line),
    });
    const warmUp = async () => {
      await flushStreams();
      jest.advanceTimersByTime(warmupDelayMs);
      await flushStreams();
    };
    await warmUp();
    await pool.ready();
    const burst = (label: string) =>
      Promise.all([0, 1, 2, 3].map((i) => pool.ask(`prompt ${i}`, `${label}-${i}`)));
    await burst('first');
    await burst('second');
    expect(pool.status()).toEqual({ warm: 0, total: 8 });
    const secondWaits = lines
      .filter((line) => line.includes('second-'))
      .map((line) => Number(/wait=(\d+)ms/.exec(line)?.[1] ?? -1));
    expect(secondWaits).toEqual([0, 0, 0, 0]);
    await warmUp();
    expect(pool.status()).toEqual({ warm: 8, total: 8 });
    pool.close();
  });

  it('replaces a worker after a turn so each request starts fresh', async () => {
    const fake = fakeClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn: fake.spawnFn });
    await pool.ready();
    await pool.ask('first');
    await pool.ask('second');
    expect(fake.children.length).toBeGreaterThanOrEqual(2);
    expect(fake.kills()).toBeGreaterThanOrEqual(1);
    pool.close();
  });

  it('rejects the turn when claude reports an error result', async () => {
    const spawnFn = (() => {
      const child = new EventEmitter() as FakeChild;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      let buffer = '';
      child.stdin.on('data', (chunk) => {
        buffer += chunk.toString();
        if (!buffer.includes('\n')) return;
        const text = JSON.parse(buffer.split('\n')[0]).message.content[0].text as string;
        buffer = '';
        const reply = text === 'Reply with OK' ? 'OK' : null;
        child.stdout.write(
          `${JSON.stringify({ type: 'result', is_error: reply === null, result: reply ?? 'boom' })}\n`,
        );
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn });
    await pool.ready();
    await expect(pool.ask('bad')).rejects.toThrow(/boom/);
    pool.close();
  });
});

describe('createNexusPool with another model', () => {
  it('starts workers on the chosen model', async () => {
    const seen: string[][] = [];
    const fake = fakeClaudeSpawn();
    const spawnFn = ((command: string, args: string[], options: object) => {
      seen.push(args);
      return (fake.spawnFn as unknown as (c: string, a: string[], o: object) => unknown)(command, args, options);
    }) as unknown as typeof import('node:child_process').spawn;
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn, model: 'haiku', log: () => {} });
    await pool.ready();
    expect(seen[0]).toEqual(nexusStreamArgs('haiku'));
    pool.close();
  });

  it('logs a repeated warm-up failure once and waits longer between tries', async () => {
    const lines: string[] = [];
    const delays: number[] = [];
    let reachedLastDelay = () => {};
    const lastDelay = new Promise<void>((resolve) => {
      reachedLastDelay = resolve;
    });
    const spawnFn = (() => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => {},
      });
      queueMicrotask(() =>
        child.stdout.write(`${JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key' })}\n`),
      );
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const pool = createNexusPool({
      cwd: '/project',
      size: 1,
      spawnFn,
      log: (line) => lines.push(line),
      retry: (fn, ms) => {
        delays.push(ms);
        if (delays.length < 9) setTimeout(fn, 0);
        else reachedLastDelay();
      },
    });
    await lastDelay;
    pool.close();
    expect(lines.filter((line) => line.includes('Invalid API key'))).toHaveLength(1);
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });
});

// Slowest glm-5p3-flash reply seen behind Nexus Auto in a 15-job run on 0.9.0.
const SLOWEST_MEASURED_REPLY_MS = 58_700;
// Cloudflare closes a proxied request with no answer after 100 s (error 524),
// which a synchronous ask such as POST /adjust meets in --remote mode.
const CLOUDFLARE_PROXY_LIMIT_MS = 100_000;

// Warms at once, then answers each ask after replyAfterMs, or never when null.
function slowClaudeSpawn(replyAfterMs: number | null) {
  return (() => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => {},
    });
    let buffer = '';
    child.stdin.on('data', (chunk) => {
      buffer += chunk.toString();
      let index: number;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const text = JSON.parse(buffer.slice(0, index)).message.content[0].text as string;
        buffer = buffer.slice(index + 1);
        const warmup = text === 'Reply with OK';
        const reply = () =>
          child.stdout.write(`${JSON.stringify({ type: 'result', result: warmup ? 'OK' : 'slow reply' })}\n`);
        if (warmup) reply();
        else if (replyAfterMs !== null) setTimeout(reply, replyAfterMs);
      }
    });
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
}

type Outcome = { reply: string } | { error: string } | null;

async function flushStreams() {
  for (let i = 0; i < 5; i += 1) await new Promise<void>((resolve) => process.nextTick(resolve));
}

async function askWithFakeClock(options: { replyAfterMs: number | null; timeoutMs?: number }) {
  const pool = createNexusPool({
    cwd: '/project',
    size: 1,
    spawnFn: slowClaudeSpawn(options.replyAfterMs),
    log: () => {},
    retry: () => {},
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
  await pool.ready();
  jest.useFakeTimers();
  let outcome: Outcome = null;
  void pool.ask('make it pop').then(
    (reply) => {
      outcome = { reply };
    },
    (error: Error) => {
      outcome = { error: error.message };
    },
  );
  await flushStreams();
  const advance = async (ms: number): Promise<Outcome> => {
    jest.advanceTimersByTime(ms);
    await flushStreams();
    return outcome;
  };
  const finish = () => {
    jest.useRealTimers();
    pool.close();
  };
  return { advance, finish };
}

describe('createNexusPool ask timeout', () => {
  it('leaves headroom over the slowest measured reply and stays under the tunnel limit', () => {
    expect(DEFAULT_ASK_TIMEOUT_MS).toBeGreaterThanOrEqual(SLOWEST_MEASURED_REPLY_MS * 1.5);
    expect(DEFAULT_ASK_TIMEOUT_MS).toBeLessThan(CLOUDFLARE_PROXY_LIMIT_MS);
  });

  it('keeps the slowest measured reply by default', async () => {
    const clock = await askWithFakeClock({ replyAfterMs: SLOWEST_MEASURED_REPLY_MS });
    try {
      expect(await clock.advance(SLOWEST_MEASURED_REPLY_MS - 1)).toBeNull();
      expect(await clock.advance(1)).toEqual({ reply: 'slow reply' });
    } finally {
      clock.finish();
    }
  });

  it.each([
    ['the default', undefined, DEFAULT_ASK_TIMEOUT_MS],
    ['the timeoutMs option', 30_000, 30_000],
    ['a longer timeoutMs option', 150_000, 150_000],
  ])('drops an ask that never answers after %s', async (_name, timeoutMs, expectedMs) => {
    const clock = await askWithFakeClock({ replyAfterMs: null, timeoutMs });
    try {
      expect(await clock.advance(expectedMs - 1)).toBeNull();
      expect(await clock.advance(1)).toEqual({ error: `claude timed out after ${expectedMs}ms` });
    } finally {
      clock.finish();
    }
  });
});

describe('createNexusPool when the API refuses', () => {
  function poolReporting(event: object, lines: string[]) {
    const spawnFn = (() => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => {},
      });
      queueMicrotask(() => child.stdout.write(`${JSON.stringify(event)}\n`));
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    return createNexusPool({ cwd: '/project', size: 2, spawnFn, log: (line) => lines.push(line), retry: () => {} });
  }

  it.each([401, 403])('reports a rejected key at once instead of waiting for claude to give up (%d)', async (status) => {
    const lines: string[] = [];
    const pool = poolReporting(
      { type: 'system', subtype: 'api_retry', attempt: 1, error_status: status, error: 'authentication_failed' },
      lines,
    );
    await flushStreams();
    pool.close();
    expect(lines).toEqual([
      `[swipe] a model worker could not start, retrying: the API rejected your key or login (${status} authentication_failed)`,
    ]);
  });

  it('lets claude retry a temporary error', async () => {
    const lines: string[] = [];
    const pool = poolReporting(
      { type: 'system', subtype: 'api_retry', attempt: 1, error_status: 529, error: 'overloaded' },
      lines,
    );
    await flushStreams();
    pool.close();
    expect(lines).toEqual([]);
  });
});

// Children the test drives by hand; warm() answers the warm-up prompt.
function manualClaudeSpawn() {
  const children: Array<FakeChild & { writes: string[]; warm: () => void; answer: (reply: string) => void }> = [];
  const spawnFn = (() => {
    const writes: string[] = [];
    const answer = (reply: string) =>
      void child.stdout.write(`${JSON.stringify({ type: 'result', result: reply })}\n`);
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => {},
      writes,
      warm: () => answer('OK'),
      answer,
    });
    child.stdin.on('data', (chunk: Buffer) => writes.push(chunk.toString()));
    children.push(child);
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
  return { spawnFn, children };
}

function brokenPipe(): Error {
  return Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
}

describe('createNexusPool when a worker process dies', () => {
  function onePool(retries: Array<() => void> = []) {
    const fake = manualClaudeSpawn();
    const lines: string[] = [];
    const pool = createNexusPool({
      cwd: '/project',
      size: 1,
      spawnFn: fake.spawnFn,
      log: (line) => lines.push(line),
      retry: (fn) => void retries.push(fn),
    });
    return { fake, pool, lines, retries };
  }

  it('fails only the running ask when the process closes its input mid-write', async () => {
    const { fake, pool } = onePool();
    fake.children[0].warm();
    await pool.ready();
    const asked = pool.ask('make it pop');
    await flushStreams();
    expect(() => fake.children[0].stdin.emit('error', brokenPipe())).not.toThrow();
    fake.children[0].emit('close', 1);
    await expect(asked).rejects.toThrow('claude exited with code 1');
    pool.close();
  });

  it('replaces a worker that exits while idle instead of handing it the next ask', async () => {
    const { fake, pool, lines, retries } = onePool();
    fake.children[0].warm();
    await pool.ready();
    fake.children[0].emit('close', 137);
    expect(pool.status()).toEqual({ warm: 0, total: 1 });
    expect(lines.filter((line) => line.includes('exited with code 137'))).toHaveLength(1);
    const asked = pool.ask('make it pop');
    expect(retries).toHaveLength(1);
    retries[0]();
    fake.children[1].warm();
    await flushStreams();
    fake.children[1].answer('new look');
    expect(await asked).toBe('new look');
    expect(fake.children[0].writes.join('')).not.toContain('make it pop');
    pool.close();
  });
});

describe('streamed replies split across chunks', () => {
  const REPLY = 'Café “déjà vu” 日本 🎉';

  // Cuts the bytes inside the first multi-byte character.
  function splitInsideCharacter(text: string): [Buffer, Buffer] {
    const bytes = Buffer.from(text, 'utf8');
    const cut = bytes.findIndex((byte) => byte >= 0x80) + 1;
    return [bytes.subarray(0, cut), bytes.subarray(cut)];
  }

  it('keeps a character whose bytes arrive in two chunks', async () => {
    const fake = manualClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn: fake.spawnFn, log: () => {}, retry: () => {} });
    fake.children[0].warm();
    await pool.ready();
    const asked = pool.ask('make it pop');
    await flushStreams();
    for (const chunk of splitInsideCharacter(`${JSON.stringify({ type: 'result', result: REPLY })}\n`)) {
      fake.children[0].stdout.write(chunk);
      await flushStreams();
    }
    expect(await asked).toBe(REPLY);
    pool.close();
  });

  it('keeps it in a one-shot ask too', async () => {
    const fake = manualClaudeSpawn();
    const asked = askNexus('make it pop', { cwd: '/project', spawnFn: fake.spawnFn });
    for (const chunk of splitInsideCharacter(REPLY)) {
      fake.children[0].stdout.write(chunk);
      await flushStreams();
    }
    fake.children[0].emit('close', 0);
    expect(await asked).toBe(REPLY);
  });
});

describe('createNexusPool close', () => {
  function coldPool() {
    const fake = manualClaudeSpawn();
    return createNexusPool({ cwd: '/project', size: 1, spawnFn: fake.spawnFn, log: () => {}, retry: () => {} });
  }

  const settledWithin = (ask: Promise<string>, ms: number) =>
    Promise.race([
      ask.then(
        (reply) => ({ reply }),
        (error: Error) => ({ error: error.message }),
      ),
      Bun.sleep(ms).then(() => 'still waiting'),
    ]);

  it('rejects an ask that is still waiting for a worker', async () => {
    const pool = coldPool();
    const asked = pool.ask('make it pop');
    pool.close();
    expect(await settledWithin(asked, 20)).toEqual({ error: 'the model pool is closed' });
  });

  it('rejects an ask made after it closed', async () => {
    const pool = coldPool();
    pool.close();
    expect(await settledWithin(pool.ask('make it pop'), 20)).toEqual({ error: 'the model pool is closed' });
  });
});

describe('createNexusPool when claude cannot start', () => {
  const REJECTED_KEY = 'the API rejected your key or login (401 authentication_failed)';

  type ManualChild = ReturnType<typeof manualClaudeSpawn>['children'][number];

  const failures: Array<[string, (child: ManualChild) => void, string]> = [
    [
      'claude is not installed',
      (child) => void child.emit('error', new Error('spawn claude ENOENT')),
      'spawn claude ENOENT',
    ],
    ['claude exits at once', (child) => void child.emit('close', 1), 'claude exited with code 1'],
    [
      'the key is rejected',
      (child) =>
        void child.stdout.write(
          `${JSON.stringify({ type: 'system', subtype: 'api_retry', error_status: 401, error: 'authentication_failed' })}\n`,
        ),
      REJECTED_KEY,
    ],
  ];
  const [, rejectKey] = failures[2];

  function coldPool(size: number) {
    const fake = manualClaudeSpawn();
    const retries: Array<() => void> = [];
    const pool = createNexusPool({
      cwd: '/project',
      size,
      spawnFn: fake.spawnFn,
      log: () => {},
      retry: (fn) => void retries.push(fn),
    });
    const failStarting = async (fail: (child: ManualChild) => void) => {
      for (const child of fake.children.slice(-size)) fail(child);
      await flushStreams();
    };
    const retryAll = () => {
      for (const retry of retries.splice(0)) retry();
    };
    const failRounds = async (rounds: number, fail: (child: ManualChild) => void) => {
      for (let round = 0; round < rounds; round += 1) {
        if (round > 0) retryAll();
        await failStarting(fail);
      }
    };
    return { fake, pool, retries, retryAll, failStarting, failRounds };
  }

  function track(ask: Promise<string>) {
    const seen: { outcome: Outcome } = { outcome: null };
    ask.then(
      (reply) => {
        seen.outcome = { reply };
      },
      (error: Error) => {
        seen.outcome = { error: error.message };
      },
    );
    return seen;
  }

  it.each(failures)('fails every waiting ask after the third failed start of each worker when %s', async (_name, fail, text) => {
    const { pool, retryAll, failStarting, failRounds } = coldPool(2);
    const asks = [track(pool.ask('one')), track(pool.ask('two')), track(pool.ask('three'))];
    await failRounds(2, fail);
    expect(asks.map((ask) => ask.outcome)).toEqual([null, null, null]);
    retryAll();
    await failStarting(fail);
    for (const { outcome } of asks) {
      expect(outcome).toEqual({ error: expect.stringContaining(text) });
      expect(outcome).toEqual({ error: expect.stringContaining('expo-swipe doctor') });
    }
    pool.close();
  });

  it('keeps asks waiting while one worker has not failed three times', async () => {
    const { fake, pool, retries } = coldPool(2);
    const ask = track(pool.ask('make it pop'));
    for (let round = 0; round < 4; round += 1) {
      if (round > 0) retries.shift()?.();
      rejectKey(fake.children[round === 0 ? 0 : fake.children.length - 1]);
      await flushStreams();
    }
    expect(ask.outcome).toBeNull();
    fake.children[1].warm();
    await flushStreams();
    fake.children[1].answer('new look');
    await flushStreams();
    expect(ask.outcome).toEqual({ reply: 'new look' });
    pool.close();
  });

  it('fails a later ask at once with the same message, also while a retry is starting', async () => {
    const { pool, retryAll, failRounds } = coldPool(2);
    const first = track(pool.ask('one'));
    await failRounds(3, rejectKey);
    const whileDead = track(pool.ask('two'));
    await flushStreams();
    expect(whileDead.outcome).toEqual({ error: expect.stringContaining(REJECTED_KEY) });
    expect(whileDead.outcome).toEqual(first.outcome);
    retryAll();
    const whileRetrying = track(pool.ask('three'));
    await flushStreams();
    expect(whileRetrying.outcome).toEqual(first.outcome);
    pool.close();
  });

  it('gives an error the phone can show with its cause', async () => {
    const { pool, failRounds } = coldPool(1);
    await failRounds(3, rejectKey);
    const error = await pool.ask('make it pop').catch((reason: Error) => reason.message);
    expect(askFailureReason(error)).toBe(
      'claude could not start: the API rejected your key or login (401). Run npx expo-swipe doctor on the computer running Swipe.',
    );
    pool.close();
  });

  it('reports the latest failure when the reason changes', async () => {
    const { pool, failRounds, retryAll, failStarting } = coldPool(1);
    await failRounds(3, rejectKey);
    retryAll();
    await failStarting((child) => void child.emit('error', new Error('spawn claude ENOENT')));
    const ask = track(pool.ask('make it pop'));
    await flushStreams();
    expect(ask.outcome).toEqual({ error: expect.stringContaining('spawn claude ENOENT') });
    pool.close();
  });

  it('keeps retrying and answers again once a worker starts', async () => {
    const { fake, pool, retryAll, failRounds } = coldPool(2);
    await failRounds(3, rejectKey);
    const early = track(pool.ask('too early'));
    await flushStreams();
    expect(early.outcome).toEqual({ error: expect.stringContaining(REJECTED_KEY) });
    retryAll();
    const [recovered] = fake.children.slice(-2);
    recovered.warm();
    await flushStreams();
    const ask = track(pool.ask('make it pop'));
    await flushStreams();
    recovered.answer('new look');
    await flushStreams();
    expect(ask.outcome).toEqual({ reply: 'new look' });
    pool.close();
  });

  it('keeps asks waiting through the first failed restarts of a pool that has been ready', async () => {
    const { fake, pool, failRounds, retryAll } = coldPool(1);
    fake.children[0].warm();
    await pool.ready();
    fake.children[0].emit('close', 1);
    const ask = track(pool.ask('make it pop'));
    retryAll();
    await failRounds(4, rejectKey);
    expect(ask.outcome).toBeNull();
    retryAll();
    const restarted = fake.children[fake.children.length - 1];
    restarted.warm();
    await flushStreams();
    restarted.answer('new look');
    await flushStreams();
    expect(ask.outcome).toEqual({ reply: 'new look' });
    pool.close();
  });

  describe('after the pool has been ready', () => {
    const RESTARTS = 6;

    async function lostPool(size: number) {
      const cold = coldPool(size);
      for (const child of cold.fake.children) child.warm();
      await cold.pool.ready();
      const loseWorkers = async () => {
        for (const child of cold.fake.children.slice(-size)) child.emit('close', 1);
        await flushStreams();
        cold.retryAll();
      };
      await loseWorkers();
      return { ...cold, loseWorkers };
    }

    it('fails waiting and later asks once every worker has failed six times in a row', async () => {
      const { pool, retryAll, failRounds } = await lostPool(2);
      const waiting = track(pool.ask('one'));
      await failRounds(RESTARTS - 2, rejectKey);
      expect(waiting.outcome).toBeNull();
      retryAll();
      await failRounds(1, rejectKey);
      expect(waiting.outcome).toEqual({ error: expect.stringContaining(REJECTED_KEY) });
      expect(waiting.outcome).toEqual({ error: expect.stringContaining('expo-swipe doctor') });
      const later = track(pool.ask('two'));
      await flushStreams();
      expect(later.outcome).toEqual(waiting.outcome);
      pool.close();
    });

    it('answers again once a worker comes back', async () => {
      const { fake, pool, retryAll, failRounds } = await lostPool(2);
      await failRounds(RESTARTS, rejectKey);
      retryAll();
      const [recovered] = fake.children.slice(-2);
      recovered.warm();
      await flushStreams();
      const ask = track(pool.ask('make it pop'));
      await flushStreams();
      recovered.answer('new look');
      await flushStreams();
      expect(ask.outcome).toEqual({ reply: 'new look' });
      pool.close();
    });

    it('counts again from zero after a worker came back', async () => {
      const { fake, pool, retryAll, failRounds, loseWorkers } = await lostPool(1);
      await failRounds(RESTARTS, rejectKey);
      retryAll();
      fake.children[fake.children.length - 1].warm();
      await flushStreams();
      await loseWorkers();
      const ask = track(pool.ask('make it pop'));
      await failRounds(RESTARTS - 2, rejectKey);
      expect(ask.outcome).toBeNull();
      pool.close();
    });

    it('keeps asks waiting while another worker is busy with an ask', async () => {
      const { fake, pool, retries } = coldPool(2);
      for (const child of fake.children) child.warm();
      await pool.ready();
      const running = track(pool.ask('one'));
      fake.children[1].emit('close', 1);
      const waiting = track(pool.ask('two'));
      for (let round = 0; round < RESTARTS + 1; round += 1) {
        retries.shift()?.();
        rejectKey(fake.children[fake.children.length - 1]);
        await flushStreams();
      }
      expect(waiting.outcome).toBeNull();
      fake.children[0].answer('first look');
      await flushStreams();
      expect(running.outcome).toEqual({ reply: 'first look' });
      fake.children[fake.children.length - 1].warm();
      await flushStreams();
      fake.children[fake.children.length - 1].answer('second look');
      await flushStreams();
      expect(waiting.outcome).toEqual({ reply: 'second look' });
      pool.close();
    });
  });

  it.each([
    ['that was never ready', false, 3],
    ['that has been ready', true, 6],
  ])('gives up on a pool %s even when its workers never fail at the same time', async (_name, ready, failuresEach) => {
    const { fake, pool, retries, failStarting } = coldPool(2);
    if (ready) {
      for (const child of fake.children) child.warm();
      await pool.ready();
      for (const child of fake.children.slice()) child.emit('close', 1);
      await flushStreams();
    } else {
      await failStarting(rejectKey);
    }
    const ask = track(pool.ask('make it pop'));
    const startNext = () => {
      retries.shift()?.();
      return fake.children[fake.children.length - 1];
    };
    let starting = startNext();
    for (let failed = 0; failed < 2 * failuresEach; failed += 1) {
      const next = startNext();
      rejectKey(starting);
      await flushStreams();
      starting = next;
    }
    expect(ask.outcome).toEqual({ error: expect.stringContaining(REJECTED_KEY) });
    pool.close();
  });
});
