import { spawn } from 'node:child_process';
import { NEXUS_MODEL } from './model';

export type NexusOptions = {
  cwd: string;
  timeoutMs?: number;
  spawnFn?: typeof spawn;
  model?: string;
};

// Nexus Auto routes some asks to slower models: the slowest reply measured
// took 58.7 s, so 90 s leaves headroom, and stays under the 100 s after which
// Cloudflare drops a request through the --remote tunnel that is still waiting
// on a synchronous ask.
export const DEFAULT_ASK_TIMEOUT_MS = 90_000;

export function nexusArgs(prompt: string, model: string = NEXUS_MODEL): string[] {
  return [
    '-p',
    '--model',
    model,
    '--tools',
    '',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--no-chrome',
    '--disable-slash-commands',
    '--',
    prompt,
  ];
}

export function nexusStreamArgs(model: string = NEXUS_MODEL): string[] {
  return [
    '-p',
    '--model',
    model,
    '--tools',
    '',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--no-chrome',
    '--disable-slash-commands',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
  ];
}

export type NexusImage = {
  base64: string;
  mimeType: string;
};

type WorkerResult = {
  text: string;
  model: string | null;
};

type Worker = {
  run: (prompt: string, image: NexusImage | undefined, timeoutMs: number) => Promise<WorkerResult>;
  kill: () => void;
};

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;
const FAILED_STARTS_BEFORE_GIVING_UP = 3;
// A pool that has worked is more likely to come back, so it gets longer: with
// the growing delays, six failed restarts take at least 15 s.
const FAILED_RESTARTS_BEFORE_GIVING_UP = 6;

function createWorker(options: {
  cwd: string;
  spawnFn: typeof spawn;
  model: string;
  onIdleExit: (error: Error) => void;
}): Worker {
  const child = options.spawnFn('claude', nexusStreamArgs(options.model), {
    cwd: options.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: process.env,
  });
  let buffer = '';
  let model: string | null = null;
  let pending: {
    resolve: (value: WorkerResult) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  const settle = (error: Error | null, value?: WorkerResult) => {
    if (!pending) return;
    const current = pending;
    pending = null;
    clearTimeout(current.timer);
    if (error) current.reject(error);
    else current.resolve(value ?? { text: '', model: null });
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk;
    let index: number;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      let event: {
        type?: string;
        subtype?: string;
        error_status?: number | null;
        error?: unknown;
        result?: unknown;
        is_error?: boolean;
        message?: { model?: unknown };
      };
      try {
        event = JSON.parse(line) as typeof event;
      } catch {
        continue;
      }
      if (event.type === 'assistant' && typeof event.message?.model === 'string') {
        model = event.message.model;
      }
      if (event.subtype === 'api_retry' && (event.error_status === 401 || event.error_status === 403)) {
        settle(new Error(`the API rejected your key or login (${event.error_status} ${String(event.error)})`));
        continue;
      }
      if (event.type !== 'result') continue;
      if (event.is_error) {
        settle(new Error(`claude error: ${String(event.result ?? 'unknown')}`));
      } else {
        settle(null, { text: String(event.result ?? '').trim(), model });
      }
    }
  });
  child.stderr?.on('data', () => {
    // Claude CLI prints plugin permission warnings on stderr; ignore them.
  });
  child.on('error', (error) => settle(error));
  child.stdin?.on('error', () => {
    // The process is gone; 'close' or 'error' reports why.
  });
  child.on('close', (code) => {
    const error = new Error(`claude exited with code ${code}`);
    if (pending) settle(error);
    else options.onIdleExit(error);
  });

  return {
    run(prompt, image, timeoutMs) {
      model = null;
      return new Promise<WorkerResult>((resolve, reject) => {
        if (pending) {
          reject(new Error('claude worker is busy'));
          return;
        }
        pending = {
          resolve,
          reject,
          timer: setTimeout(() => {
            child.kill('SIGKILL');
            settle(new Error(`claude timed out after ${timeoutMs}ms`));
          }, timeoutMs),
        };
        const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
        if (image) {
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: image.mimeType, data: image.base64 },
          });
        }
        child.stdin?.write(
          `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`,
        );
      });
    },
    kill() {
      child.kill('SIGKILL');
    },
  };
}

export type NexusPoolStatus = {
  warm: number;
  total: number;
};

export type NexusPool = {
  ask: (prompt: string, label?: string, image?: NexusImage) => Promise<string>;
  ready: () => Promise<void>;
  status: () => NexusPoolStatus;
  close: () => void;
};

export type NexusPoolOptions = {
  cwd: string;
  size?: number;
  spawnFn?: typeof spawn;
  warmupPrompt?: string;
  log?: (line: string) => void;
  now?: () => number;
  model?: string;
  timeoutMs?: number;
  retry?: (fn: () => void, ms: number) => void;
};

type Slot = {
  worker: Worker | null;
  state: 'warming' | 'idle' | 'busy' | 'dead';
  failures: number;
  firstReady: Promise<void>;
  markReady: () => void;
};

export function createNexusPool(options: NexusPoolOptions): NexusPool {
  const size = options.size ?? 4;
  const spawnFn = options.spawnFn ?? spawn;
  const warmupPrompt = options.warmupPrompt ?? 'Reply with OK';
  const log = options.log ?? ((line: string) => console.log(line));
  const now = options.now ?? Date.now;
  const model = options.model ?? NEXUS_MODEL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_ASK_TIMEOUT_MS;
  const retry = options.retry ?? ((fn: () => void, ms: number) => void setTimeout(fn, ms));
  let lastFailure: string | null = null;
  const waiters: Array<{ resolve: (slot: Slot) => void; reject: (error: Error) => void }> = [];
  let closed = false;
  let everReady = false;
  let cannotStart: string | null = null;

  const rejectWaiters = (error: Error) => {
    for (const waiter of waiters.splice(0)) waiter.reject(error);
  };

  const cannotStartError = (failure: string) =>
    new Error(
      `claude could not start: ${failure}. Check that claude is installed and signed in on the computer running Swipe (npx expo-swipe doctor), then try again.`,
    );

  const serveWaiters = (slot: Slot) => {
    const waiter = waiters.shift();
    if (waiter) {
      slot.state = 'busy';
      waiter.resolve(slot);
    }
  };

  const restartLater = (slot: Slot, what: string, error: Error) => {
    slot.worker?.kill();
    slot.worker = null;
    slot.state = 'dead';
    const failure = error.message.slice(0, 300);
    if (failure !== lastFailure) {
      lastFailure = failure;
      log(`[swipe] a model worker ${what}: ${failure}`);
    }
    const delay = Math.min(FIRST_RETRY_MS * 2 ** slot.failures, MAX_RETRY_MS);
    slot.failures += 1;
    const limit = everReady ? FAILED_RESTARTS_BEFORE_GIVING_UP : FAILED_STARTS_BEFORE_GIVING_UP;
    if (slots.every((each) => each.failures >= limit)) {
      cannotStart = failure;
      rejectWaiters(cannotStartError(failure));
    }
    retry(() => warmSlot(slot), delay);
  };

  const warmSlot = (slot: Slot) => {
    if (closed) return;
    const worker = createWorker({
      cwd: options.cwd,
      spawnFn,
      model,
      onIdleExit: (error) => {
        if (slot.worker === worker && slot.state === 'idle') restartLater(slot, 'stopped, restarting', error);
      },
    });
    slot.worker = worker;
    slot.state = 'warming';
    const startedAt = now();
    worker
      .run(warmupPrompt, undefined, timeoutMs)
      .then(
        (result) => {
          if (closed || slot.worker !== worker) return;
          slot.state = 'idle';
          slot.failures = 0;
          lastFailure = null;
          everReady = true;
          cannotStart = null;
          log(`[swipe] worker warm: warmup=${now() - startedAt}ms model=${result.model ?? 'unknown'}`);
          slot.markReady();
          serveWaiters(slot);
        },
        (error: Error) => {
          if (closed || slot.worker !== worker) return;
          restartLater(slot, 'could not start, retrying', error);
        },
      );
  };

  const slots: Slot[] = [];
  for (let i = 0; i < size; i += 1) {
    let markReady!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      markReady = resolve;
    });
    const slot: Slot = { worker: null, state: 'dead', failures: 0, firstReady, markReady };
    slots.push(slot);
    warmSlot(slot);
  }

  const closedError = () => new Error('the model pool is closed');

  const acquire = (): Promise<Slot> => {
    if (closed) return Promise.reject(closedError());
    const idle = slots.find((slot) => slot.state === 'idle');
    if (idle) {
      idle.state = 'busy';
      return Promise.resolve(idle);
    }
    if (cannotStart !== null) return Promise.reject(cannotStartError(cannotStart));
    return new Promise<Slot>((resolve, reject) => {
      waiters.push({ resolve, reject });
    });
  };

  const retire = (slot: Slot) => {
    slot.worker?.kill();
    slot.worker = null;
    slot.state = 'dead';
    warmSlot(slot);
  };

  return {
    async ask(prompt, label, image) {
      const startedAt = now();
      const slot = await acquire();
      const acquiredAt = now();
      const worker = slot.worker;
      if (!worker) throw new Error('claude worker unavailable');
      try {
        const result = await worker.run(prompt, image, timeoutMs);
        const finishedAt = now();
        log(
          `[swipe] ${model === NEXUS_MODEL ? 'nexus' : model}${label ? ` ${label}` : ''}: wait=${acquiredAt - startedAt}ms response=${finishedAt - acquiredAt}ms model=${result.model ?? 'unknown'}`,
        );
        return result.text;
      } finally {
        retire(slot);
      }
    },
    ready() {
      return Promise.all(slots.map((slot) => slot.firstReady)).then(() => undefined);
    },
    status() {
      return { warm: slots.filter((slot) => slot.state === 'idle').length, total: size };
    },
    close() {
      closed = true;
      rejectWaiters(closedError());
      for (const slot of slots) {
        slot.worker?.kill();
        slot.worker = null;
        slot.state = 'dead';
      }
    },
  };
}

export function askNexus(prompt: string, options: NexusOptions): Promise<string> {
  const spawnFn = options.spawnFn ?? spawn;
  const timeoutMs = options.timeoutMs ?? DEFAULT_ASK_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const child = spawnFn('claude', nexusArgs(prompt, options.model), {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error: Error | null, value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value ?? '');
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`claude timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (code === 0) finish(null, stdout.trim());
      else {
        // claude prints the reason on stdout; stderr often holds unrelated plugin warnings.
        const detail = [stdout, stderr].map((text) => text.trim().slice(-600)).filter(Boolean).join('\n');
        finish(new Error(`claude exited with code ${code}: ${detail}`));
      }
    });
  });
}
