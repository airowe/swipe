import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { APPLE_HELPER_SOURCE } from './appleHelperSource';
import type { NexusPool } from './nexus';
import { spawnRunner, type Runner } from './prMode';

const REQUEST_TIMEOUT_MS = 120_000;
const TOO_LONG = /context (window )?size|contextWindow/i;

export type AppleHelperOptions = {
  cacheDir: string;
  platform: NodeJS.Platform;
  exists: (path: string) => boolean;
  write: (path: string, content: string) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  run: Runner;
};

export function appleHelperPath(cacheDir: string): string {
  const hash = createHash('sha256').update(APPLE_HELPER_SOURCE).digest('hex').slice(0, 16);
  return join(cacheDir, `apple-model-${hash}`);
}

export async function buildAppleHelper(options: AppleHelperOptions): Promise<string> {
  if (options.platform !== 'darwin') {
    throw new Error("Apple's on-device model needs a Mac with Apple Intelligence");
  }
  const target = appleHelperPath(options.cacheDir);
  if (options.exists(target)) return target;
  const source = `${target}.swift`;
  const unfinished = `${target}.${process.pid}.tmp`;
  await options.write(source, APPLE_HELPER_SOURCE);
  const built = await options.run('xcrun', ['swiftc', '-O', source, '-o', unfinished], { cwd: options.cacheDir });
  if (built.code !== 0) {
    throw new Error(
      `could not compile the on-device model helper (needs macOS 26 or later and Xcode 26 or later): ${built.stderr.trim().slice(0, 600)}`,
    );
  }
  await options.rename(unfinished, target);
  return target;
}

export function buildAppleHelperOnThisMac(): Promise<string> {
  return buildAppleHelper({
    cacheDir: join(homedir(), 'Library', 'Caches', 'expo-swipe'),
    platform: process.platform,
    exists: existsSync,
    write: async (path, content) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, 'utf8');
    },
    rename,
    run: spawnRunner,
  });
}

export type AppleModelPoolOptions = {
  helper?: () => Promise<string>;
  spawnFn?: typeof spawn;
  log?: (line: string) => void;
  now?: () => number;
  timeoutMs?: number;
};

type Helper = {
  request: (prompt: string) => Promise<string>;
  stopped: () => boolean;
  kill: () => void;
};

type HelperMessage = { ready?: boolean; reason?: string; id?: number; text?: string; error?: string };

function parseMessage(line: string): HelperMessage | null {
  try {
    return JSON.parse(line) as HelperMessage;
  } catch {
    return null;
  }
}

function replyError(detail: string): Error {
  return new Error(
    TOO_LONG.test(detail)
      ? 'this component is too long for the on-device model; pick a smaller one or start Swipe with another --model'
      : `the on-device model failed: ${detail.slice(0, 300)}`,
  );
}

function startHelper(child: ChildProcess, timeoutMs: number): Promise<Helper> {
  let nextId = 0;
  let buffer = '';
  let stopped: Error | null = null;
  let pending: { id: number; resolve: (text: string) => void; reject: (error: Error) => void } | null = null;

  return new Promise<Helper>((resolveHelper, rejectHelper) => {
    const stop = (error: Error) => {
      stopped ??= error;
      child.kill();
      rejectHelper(error);
      pending?.reject(error);
      pending = null;
    };
    const request = (prompt: string) =>
      new Promise<string>((resolve, reject) => {
        if (stopped) {
          reject(stopped);
          return;
        }
        nextId += 1;
        const timer = setTimeout(
          () => stop(new Error(`the on-device model timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
        pending = {
          id: nextId,
          resolve: (text) => {
            clearTimeout(timer);
            resolve(text);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        };
        child.stdin?.write(`${JSON.stringify({ id: nextId, prompt })}\n`);
      });

    const onMessage = (message: HelperMessage) => {
      if (message.ready === true) {
        resolveHelper({
          request,
          stopped: () => stopped !== null,
          kill: () => stop(new Error('the on-device model was stopped')),
        });
        return;
      }
      if (message.ready === false) {
        stop(new Error(`Apple's on-device model is not available: ${message.reason ?? 'unknown reason'}`));
        return;
      }
      if (!pending || message.id !== pending.id) return;
      const current = pending;
      pending = null;
      if (typeof message.text === 'string') current.resolve(message.text.trim());
      else current.reject(replyError(message.error ?? 'no reply'));
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const message = parseMessage(line);
        if (message) onMessage(message);
      }
    });
    child.stdin?.on('error', stop);
    child.on('error', stop);
    child.on('close', (code) => stop(new Error(`the on-device model helper exited with code ${code}`)));
  });
}

// One helper answering one prompt at a time: the Mac runs a single on-device model,
// so parallel prompts only make the first version arrive later.
export function createAppleModelPool(options: AppleModelPoolOptions = {}): NexusPool {
  const helperPath = options.helper ?? buildAppleHelperOnThisMac;
  const spawnFn = options.spawnFn ?? spawn;
  const log = options.log ?? ((line: string) => console.log(line));
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let closed = false;
  let running: Helper | null = null;
  let queued = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const launch = async (): Promise<Helper> => {
    const path = await helperPath();
    const started = await startHelper(spawnFn(path, [], { stdio: ['pipe', 'pipe', 'ignore'] }), timeoutMs);
    if (closed) started.kill();
    else running = started;
    return started;
  };
  let helper = launch();
  helper.catch(() => {});

  const relaunchIfStopped = (current: Helper) => {
    if (closed || !current.stopped()) return;
    running = null;
    helper = launch();
    helper.catch(() => {});
  };

  const runNext = async (prompt: string, label: string | undefined): Promise<string> => {
    relaunchIfStopped(await helper);
    const current = await helper;
    const startedAt = now();
    try {
      const text = await current.request(prompt);
      log(`[swipe] on-device${label ? ` ${label}` : ''}: response=${now() - startedAt}ms`);
      return text;
    } catch (error) {
      relaunchIfStopped(current);
      throw error;
    }
  };

  return {
    async ask(prompt, label, image) {
      if (image) throw new Error('the on-device model cannot read images; start Swipe with another --model');
      queued += 1;
      const result = queue.then(() => runNext(prompt, label));
      queue = result.catch(() => {});
      try {
        return await result;
      } finally {
        queued -= 1;
      }
    },
    ready: () => helper.then(() => undefined),
    status: () => ({ warm: running && queued === 0 ? 1 : 0, total: 1 }),
    close() {
      closed = true;
      running?.kill();
      running = null;
    },
  };
}
