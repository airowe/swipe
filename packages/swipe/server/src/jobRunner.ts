// Shared state for generation jobs: versions arrive one by one from parallel
// asks, and the client long-polls with waitForVersions until the job is done.

export type JobSnapshot<V> = {
  versions: V[];
  dropped: number;
  done: boolean;
  plan: string | null;
  question: string | null;
};

export type VersionJob<V> = {
  snapshot: () => JobSnapshot<V>;
  waitForVersions: (since: number, timeoutMs: number) => Promise<JobSnapshot<V>>;
  finished: Promise<void>;
};

export type JobRunner<V extends { index: number }> = {
  job: VersionJob<V>;
  addVersion: (version: Omit<V, 'index'>) => void;
  drop: () => void;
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

export function createJobRunner<V extends { index: number }>(pending: number): JobRunner<V> {
  const versions: V[] = [];
  const waiters = new Set<Waiter<V>>();
  let dropped = 0;
  let remaining = pending;
  let done = false;
  let plan: string | null = null;
  let question: string | null = null;
  let planDelivered = false;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const snapshot = (): JobSnapshot<V> => ({ versions: [...versions], dropped, done, plan, question });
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
    drop() {
      if (question !== null) return;
      dropped += 1;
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

// One ask per direction, in parallel. A rejected reply is asked for once more
// with its reason; a reply still rejected is dropped with the last reason. A
// failed ask is dropped at once: it may already have waited the full timeout.
export function runDirections<V extends { index: number }>(
  runner: JobRunner<V>,
  input: {
    directions: readonly string[];
    ask: (direction: string, retry?: Retry) => Promise<string>;
    accept: (reply: string, direction: string) => Candidate<V> | Promise<Candidate<V>>;
    onDrop?: (reason: string, direction: string) => void;
  },
): void {
  const drop = (reason: string, direction: string) => {
    runner.drop();
    input.onDrop?.(reason, direction);
  };
  const attempt = async (direction: string, retry?: Retry): Promise<void> => {
    const candidate = await input.accept(await input.ask(direction, retry), direction);
    if (candidate.ok) runner.addVersion(candidate.version);
    else if (retry || runner.job.snapshot().question !== null) drop(candidate.reason, direction);
    else await attempt(direction, { reason: candidate.reason });
  };
  for (const direction of input.directions) {
    attempt(direction)
      .catch((error: unknown) => {
        drop(`ask failed: ${(error as Error)?.message ?? String(error)}`, direction);
      })
      .finally(runner.settle);
  }
}
