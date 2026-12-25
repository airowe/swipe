import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, jest } from 'bun:test';
import { appleHelperPath, buildAppleHelper, createAppleModelPool } from './appleModel';

type Request = { id: number; prompt: string };
type FakeChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => void };

function fakeHelper(options: { status?: object; reply?: (request: Request) => object | null } = {}) {
  const children: FakeChild[] = [];
  const requests: Request[] = [];
  let kills = 0;
  const spawnFn = ((command: string) => {
    expect(command).toBe('/cache/helper');
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => {
        kills += 1;
      },
    }) as FakeChild;
    children.push(child);
    child.stdin.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        const request = JSON.parse(line) as Request;
        requests.push(request);
        const reply = options.reply ? options.reply(request) : { text: `reply to ${request.prompt}` };
        if (reply) child.stdout.write(`${JSON.stringify({ id: request.id, ...reply })}\n`);
      }
    });
    queueMicrotask(() => child.stdout.write(`${JSON.stringify(options.status ?? { ready: true })}\n`));
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
  return { spawnFn, children, requests, kills: () => kills };
}

afterEach(() => {
  jest.useRealTimers();
});

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await nextTurn();
}

function pool(fake: ReturnType<typeof fakeHelper>, overrides: { timeoutMs?: number } = {}) {
  return createAppleModelPool({
    helper: async () => '/cache/helper',
    spawnFn: fake.spawnFn,
    log: () => {},
    ...overrides,
  });
}

describe('createAppleModelPool', () => {
  it('answers each prompt and reports one ready worker', async () => {
    const fake = fakeHelper();
    const model = pool(fake);
    expect(model.status()).toEqual({ warm: 0, total: 1 });
    await model.ready();
    expect(model.status()).toEqual({ warm: 1, total: 1 });
    expect(await Promise.all([model.ask('a'), model.ask('b')])).toEqual(['reply to a', 'reply to b']);
    expect(fake.children).toHaveLength(1);
    model.close();
    expect(fake.kills()).toBe(1);
  });

  it('sends one prompt at a time', async () => {
    const fake = fakeHelper({ reply: () => null });
    const model = pool(fake);
    await model.ready();
    const first = model.ask('a');
    const second = model.ask('b');
    await until(() => fake.requests.length > 0);
    await nextTurn();
    expect(fake.requests.map((request) => request.prompt)).toEqual(['a']);
    fake.children[0].stdout.write(`${JSON.stringify({ id: fake.requests[0].id, text: 'A' })}\n`);
    expect(await first).toBe('A');
    await until(() => fake.requests.length > 1);
    expect(fake.requests.map((request) => request.prompt)).toEqual(['a', 'b']);
    fake.children[0].stdout.write(`${JSON.stringify({ id: fake.requests[1].id, text: 'B' })}\n`);
    expect(await second).toBe('B');
    model.close();
  });

  it('explains a component that does not fit and keeps answering', async () => {
    const fake = fakeHelper({
      reply: (request) => (request.prompt === 'long' ? { error: 'Content contains 7172 tokens, which exceeds the maximum allowed context size of 4096.' } : { text: 'ok' }),
    });
    const model = pool(fake);
    await expect(model.ask('long')).rejects.toThrow('too long for the on-device model');
    expect(await model.ask('short')).toBe('ok');
    model.close();
  });

  it('rejects images', async () => {
    const model = pool(fakeHelper());
    await expect(model.ask('look', 'plan', { base64: 'aGk=', mimeType: 'image/png' })).rejects.toThrow('cannot read images');
    model.close();
  });

  it('says why the model is unavailable', async () => {
    const model = pool(fakeHelper({ status: { ready: false, reason: 'appleIntelligenceNotEnabled' } }));
    await expect(model.ready()).rejects.toThrow('appleIntelligenceNotEnabled');
    await expect(model.ask('a')).rejects.toThrow('appleIntelligenceNotEnabled');
    model.close();
  });

  it('restarts the helper after a timeout', async () => {
    const fake = fakeHelper({ reply: (request) => (request.prompt === 'slow' ? null : { text: 'ok' }) });
    const model = pool(fake, { timeoutMs: 20 });
    jest.useFakeTimers();
    const slow = model.ask('slow');
    await until(() => fake.requests.length === 1);
    jest.advanceTimersByTime(20);
    await expect(slow).rejects.toThrow('timed out after 20ms');
    expect(await model.ask('next')).toBe('ok');
    expect(fake.children).toHaveLength(2);
    model.close();
  });
});

describe('createAppleModelPool when the helper dies', () => {
  const brokenPipe = () => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });

  it('starts a new helper after a broken pipe', async () => {
    const fake = fakeHelper({ reply: (request) => (request.prompt === 'lost' ? null : { text: 'ok' }) });
    const model = pool(fake);
    await model.ready();
    const lost = model.ask('lost');
    await Bun.sleep(0);
    fake.children[0].stdin.emit('error', brokenPipe());
    fake.children[0].emit('close', 1);
    await expect(lost).rejects.toThrow('EPIPE');
    expect(await model.ask('next')).toBe('ok');
    expect(fake.children).toHaveLength(2);
    model.close();
  });

  it('answers the next prompt when the helper exited while idle', async () => {
    const fake = fakeHelper();
    const model = pool(fake);
    await model.ready();
    fake.children[0].emit('close', 9);
    expect(await model.ask('next')).toBe('reply to next');
    expect(fake.children).toHaveLength(2);
    model.close();
  });

  it('does not start a helper after it closed', async () => {
    const fake = fakeHelper();
    const model = pool(fake);
    await model.ready();
    model.close();
    await expect(model.ask('late')).rejects.toThrow('stopped');
    expect(fake.children).toHaveLength(1);
  });
});

describe('buildAppleHelper', () => {
  function deps(overrides: Partial<Parameters<typeof buildAppleHelper>[0]> = {}) {
    const calls: string[][] = [];
    const written: string[] = [];
    const renamed: string[][] = [];
    return {
      calls,
      written,
      renamed,
      options: {
        cacheDir: '/cache',
        platform: 'darwin' as NodeJS.Platform,
        exists: () => false,
        write: async (path: string) => {
          written.push(path);
        },
        rename: async (from: string, to: string) => {
          renamed.push([from, to]);
        },
        run: async (cmd: string, args: string[]) => {
          calls.push([cmd, ...args]);
          return { code: 0, stdout: '', stderr: '' };
        },
        ...overrides,
      },
    };
  }

  it('compiles once and moves the finished binary into place', async () => {
    const d = deps();
    const target = appleHelperPath('/cache');
    expect(await buildAppleHelper(d.options)).toBe(target);
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0].slice(0, 2)).toEqual(['xcrun', 'swiftc']);
    expect(d.renamed).toEqual([[d.calls[0][d.calls[0].length - 1], target]]);
  });

  it('reuses a compiled helper', async () => {
    const d = deps({ exists: (path) => path === appleHelperPath('/cache') });
    expect(await buildAppleHelper(d.options)).toBe(appleHelperPath('/cache'));
    expect(d.calls).toEqual([]);
  });

  it('refuses other systems and reports a failed compile', async () => {
    await expect(buildAppleHelper(deps({ platform: 'linux' }).options)).rejects.toThrow('needs a Mac');
    const failing = deps({ run: async () => ({ code: 1, stdout: '', stderr: "error: no such module 'FoundationModels'" }) });
    await expect(buildAppleHelper(failing.options)).rejects.toThrow("no such module 'FoundationModels'");
  });
});
