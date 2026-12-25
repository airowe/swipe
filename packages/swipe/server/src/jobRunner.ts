// Shared state for generation jobs: versions arrive one by one from parallel
// asks, and the client long-polls with waitForVersions until the job is done.

import { askFailureReason, rejectionReason } from './failureReason';

export type JobSnapshot<V> = {
  versions: V[];
  dropped: number;
  done: boolean;
  plan: string | null;
  question: string | null;
  // Set once the job is done without a single version: why, in words for the user.
  failureReason?: string;
};

export type VersionJob<V> = {
  snapshot: () => JobSnapshot<V>;
  waitForVersions: (since: number, timeoutMs: number) => Promise<JobSnapshot<V>>;
  finished: Promise<void>;
};

// 'ask' when the model gave no reply, 'version' when its reply was rejected.
export type JobFailure = { kind: 'ask' | 'version'; reason: string };

export type JobRunner<V extends { index: number }> = {
  job: VersionJob<V>;
  addVersion: (version: Omit<V, 'index'>) => void;
  drop: (failure?: JobFailure) => void;
  settle: () => void;
  setPlan: (text: string) => void;
  // A question replaces the versions: the ones already made and any later
  // versions or drops are ignored.
  setQuestion: (text: string) => void;
};

type Waiter<V> = {
  since: number;
  resolve: (snapshot: JobSnapshot<V>) => void;
  timer: ReturnType<typeof setTimeout>;
};

function failureText({ kind, reason }: JobFailure): string {
  return kind === 'ask' ? askFailureReason(reason) : rejectionReason(reason);
}

export function createJobRunner<V extends { index: number }>(pending: number): JobRunner<V> {
  const versions: V[] = [];
  const waiters = new Set<Waiter<V>>();
  let dropped = 0;
  let remaining = pending;
  let done = false;
  let plan: string | null = null;
  let question: string | null = null;
  let failure: JobFailure | null = null;
  let planDelivered = false;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const snapshot = (): JobSnapshot<V> => ({
    versions: [...versions],
    dropped,
    done,
    plan,
    question,
    ...(done && failure && versions.length === 0 && question === null ? { failureReason: failureText(failure) } : {}),
  });
  const hasUnseenPlan = () => (plan !== null || question !== null) && !planDelivered;
  const ready = (since: number) => versions.length > since || hasUnseenPlan() || done;
  const deliver = (): JobSnapshot<V> => {
    if (hasUnseenPlan()) planDelivered = true;
    return snapshot();
  };

  const notify = () => {
    for (const waiter of waiters) {
      if (!ready(waiter.since)) continue;
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(deliver());
    }
  };

  const finish = () => {
    done = true;
    resolveFinished();
  };
  if (remaining <= 0) finish();

  return {
    job: {
      snapshot,
      finished,
      waitForVersions(since, timeoutMs) {
        if (ready(since)) return Promise.resolve(deliver());
        return new Promise<JobSnapshot<V>>((resolve) => {
          const waiter: Waiter<V> = {
            since,
            resolve,
            timer: setTimeout(() => {
              waiters.delete(waiter);
              resolve(snapshot());
            }, timeoutMs),
          };
          waiters.add(waiter);
        });
      },
    },
    addVersion(version) {
      if (question !== null) return;
      versions.push({ ...version, index: versions.length } as V);
    },
    drop(next) {
      if (question !== null) return;
      dropped += 1;
      if (next && (next.kind === 'ask' || failure?.kind !== 'ask')) failure = next;
    },
    settle() {
      remaining -= 1;
      if (remaining === 0) finish();
      notify();
    },
    setPlan(text) {
      plan = text;
    },
    setQuestion(text) {
      question = text;
      plan = null;
      versions.length = 0;
    },
  };
}

export type Candidate<V extends { index: number }> =
  | { ok: true; version: Omit<V, 'index'> }
  | { ok: false; reason: string };

// Set when a direction is asked again because its first reply was rejected.
export type Retry = { reason: string };

export function withRetryNote(prompt: string, retry?: Retry): string {
  if (!retry) return prompt;
  return [
    prompt,
    '',
    `Your previous reply was rejected: ${retry.reason}`,
    'Return the complete corrected file again in the same format, following every rule above.',
  ].join('\n');
}

export type RetryEvent =
  | { type: 'asked'; reason: string }
  | { type: 'accepted' }
  | { type: 'dropped'; reason: string };

export type JobHooks = {
  onDrop?: (reason: string, direction: string) => void;
  onRetry?: (event: RetryEvent, direction: string) => void;
};

function firstLine(text: string): string {
  return text.split('\n', 1)[0];
}

export function jobLogHooks(log: (line: string) => void, kind: string) {
  return {
    onDrop: (reason: string) => log(`[swipe] ${kind} candidate dropped: ${reason}`),
    onRetry: (event: RetryEvent, direction: string) => {
      if (event.type === 'asked') log(`[swipe] ${kind} asked again (${direction}): ${firstLine(event.reason)}`);
      else if (event.type === 'accepted') log(`[swipe] ${kind} retry accepted (${direction})`);
      else log(`[swipe] ${kind} retry dropped (${direction}): ${firstLine(event.reason)}`);
    },
  };
}

// One ask per direction, in parallel. A rejected reply is asked for once more
// with its reason; a reply still rejected is dropped with the last reason. A
// failed ask is dropped at once: it may already have waited the full timeout.
export function runDirections<V extends { index: number }>(
  runner: JobRunner<V>,
  input: JobHooks & {
    directions: readonly string[];
    ask: (direction: string, retry?: Retry) => Promise<string>;
    accept: (reply: string, direction: string) => Candidate<V> | Promise<Candidate<V>>;
  },
): void {
  const attempt = async (direction: string, retry?: Retry): Promise<void> => {
    let candidate: Candidate<V>;
    let failure: JobFailure | null = null;
    try {
      candidate = await input.accept(await input.ask(direction, retry), direction);
    } catch (error) {
      const message = (error as Error)?.message ?? String(error);
      failure = { kind: 'ask', reason: message };
      candidate = { ok: false, reason: `ask failed: ${message}` };
    }
    if (candidate.ok) {
      runner.addVersion(candidate.version);
      if (retry) input.onRetry?.({ type: 'accepted' }, direction);
      return;
    }
    const { reason } = candidate;
    if (!retry && !failure && runner.job.snapshot().question === null) {
      input.onRetry?.({ type: 'asked', reason }, direction);
      return attempt(direction, { reason });
    }
    runner.drop(failure ?? { kind: 'version', reason });
    input.onDrop?.(reason, direction);
    if (retry) input.onRetry?.({ type: 'dropped', reason }, direction);
  };
  for (const direction of input.directions) {
    void attempt(direction)
      .catch(() => {})
      .finally(runner.settle);
  }
}
