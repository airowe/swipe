import { extractCode, validateVersion } from './extract';
import { buildPrompt, DIRECTIONS } from './prompt';

export type RedesignRequest = {
  componentId: string;
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  complaint: string;
  baseSource?: string;
};

export type VersionEvent = {
  index: number;
  code: string;
  source: string;
  signature: string;
  name: string;
  direction: string;
};

export type JobSnapshot = {
  versions: VersionEvent[];
  dropped: number;
  done: boolean;
  error?: string;
};

export type AskFn = (prompt: string, direction: string) => Promise<string>;

export type StartJobInput = {
  source: string;
  request: RedesignRequest;
  ask: AskFn;
  directions?: readonly string[];
};

export type RedesignJob = {
  snapshot: () => JobSnapshot;
  waitForVersions: (since: number, timeoutMs: number) => Promise<JobSnapshot>;
  finished: Promise<void>;
};

type Waiter = {
  since: number;
  resolve: (snapshot: JobSnapshot) => void;
  timer: ReturnType<typeof setTimeout>;
};

export function startRedesignJob(input: StartJobInput): RedesignJob {
  const directions = input.directions ?? DIRECTIONS;
  const allowedImports = Array.from(
    new Set([...input.request.allowedImports, 'react', 'react-native']),
  );
  const versions: VersionEvent[] = [];
  const waiters = new Set<Waiter>();
  let dropped = 0;
  let done = false;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const snapshot = (): JobSnapshot => ({ versions: [...versions], dropped, done });

  const notify = () => {
    for (const waiter of waiters) {
      if (versions.length > waiter.since || done) {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(snapshot());
      }
    }
  };

  let remaining = directions.length;
  for (const direction of directions) {
    const prompt = buildPrompt({
      name: input.request.name,
      source: input.source,
      complaint: input.request.complaint,
      allowedImports,
      signature: input.request.signature,
      direction,
      baseSource: input.request.baseSource,
    });
    input
      .ask(prompt, direction)
      .then((reply) => {
        const code = extractCode(reply);
        const result = validateVersion({
          code,
          name: input.request.name,
          allowedImports,
          expectedSignature: input.request.signature,
          filename: input.request.relativeFile,
        });
        if (!result.ok) {
          dropped += 1;
          return;
        }
        versions.push({
          index: versions.length,
          code: result.compiled,
          source: result.source,
          signature: input.request.signature,
          name: input.request.name,
          direction,
        });
      })
      .catch(() => {
        dropped += 1;
      })
      .finally(() => {
        remaining -= 1;
        if (remaining === 0) {
          done = true;
          resolveFinished();
        }
        notify();
      });
  }

  return {
    snapshot,
    finished,
    waitForVersions(since, timeoutMs) {
      if (versions.length > since || done) return Promise.resolve(snapshot());
      return new Promise<JobSnapshot>((resolve) => {
        const waiter: Waiter = {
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
  };
}
