import { extractCode, validateVersion } from './extract';
import { tokenPromptLines, type TokenContext } from './tokens';
import type { NexusImage } from './nexus';
import {
  buildPlanPrompt,
  buildPrompt,
  DIRECTIONS,
  parsePlanResponse,
  type PromptHistoryEntry,
  type PromptInspiration,
  type PromptVersion,
} from './prompt';

export type { PromptInspiration } from './prompt';

export type RedesignRequest = {
  componentId: string;
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  complaint: string;
  baseSource?: string;
  history?: PromptHistoryEntry[];
  versions?: PromptVersion[];
  image?: NexusImage;
  asset?: { relativePath: string; requirePath: string };
  addImage?: boolean;
  referenceNotes?: string;
  inspiration?: PromptInspiration;
};

export type VersionEvent = {
  index: number;
  code: string;
  source: string;
  signature: string;
  name: string;
  direction: string;
  assetRequire?: string;
  tokenModule?: { source: string; module: Record<string, unknown> };
  added?: AddedComponent;
};

export type AddedComponent = {
  relativeFile: string;
  name: string;
  source: string;
  code: string;
  importSource: string;
};

export type JobSnapshot = {
  versions: VersionEvent[];
  dropped: number;
  done: boolean;
  plan: string | null;
  question: string | null;
  error?: string;
};

export type AskFn = (prompt: string, direction: string, image?: NexusImage) => Promise<string>;

export type StartJobInput = {
  source: string;
  request: RedesignRequest;
  ask: AskFn;
  directions?: readonly string[];
  tokens?: TokenContext;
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
    new Set([
      ...input.request.allowedImports,
      'react',
      'react-native',
      ...(input.request.asset ? [input.request.asset.requirePath] : []),
      ...(input.tokens ? [input.tokens.importPath] : []),
    ]),
  );
  const versions: VersionEvent[] = [];
  const waiters = new Set<Waiter>();
  let dropped = 0;
  let done = false;
  let plan: string | null = null;
  let question: string | null = null;
  let planDelivered = false;
  let ignoreVersions = false;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const snapshot = (): JobSnapshot => ({ versions: [...versions], dropped, done, plan, question });

  const hasUnseenPlan = () => (plan !== null || question !== null) && !planDelivered;

  const notify = () => {
    for (const waiter of waiters) {
      if (versions.length > waiter.since || hasUnseenPlan() || done) {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        if (hasUnseenPlan()) planDelivered = true;
        waiter.resolve(snapshot());
      }
    }
  };

  let remaining = directions.length + 1;
  const settleOne = () => {
    remaining -= 1;
    if (remaining === 0) {
      done = true;
      resolveFinished();
    }
    notify();
  };

  const planPrompt = buildPlanPrompt({
    name: input.request.name,
    source: input.source,
    complaint: input.request.complaint,
    allowedImports,
    signature: input.request.signature,
    baseSource: input.request.baseSource,
    history: input.request.history,
    versions: input.request.versions,
    referenceNotes: input.request.referenceNotes,
    inspiration: input.request.inspiration,
    tokenLines: input.tokens ? tokenPromptLines(input.tokens) : undefined,
  });
  input
    .ask(planPrompt, 'plan', input.request.image)
    .then((reply) => {
      const parsed = parsePlanResponse(reply);
      if (parsed.type === 'question') {
        question = parsed.text;
        plan = null;
        ignoreVersions = true;
        versions.length = 0;
      } else {
        plan = parsed.text;
      }
    })
    .catch(() => {
      // versions can still arrive without a plan
    })
    .finally(settleOne);

  for (const direction of directions) {
    const prompt = buildPrompt({
      name: input.request.name,
      source: input.source,
      complaint: input.request.complaint,
      allowedImports,
      signature: input.request.signature,
      direction,
      baseSource: input.request.baseSource,
      history: input.request.history,
      versions: input.request.versions,
      assetRequire: input.request.asset?.requirePath,
      referenceNotes: input.request.referenceNotes,
      inspiration: input.request.inspiration,
      tokenLines: input.tokens ? tokenPromptLines(input.tokens) : undefined,
    });
    input
      .ask(prompt, direction, input.request.image)
      .then((reply) => {
        if (ignoreVersions) return;
        const code = extractCode(reply);
        const result = validateVersion({
          code,
          name: input.request.name,
          allowedImports,
          expectedSignature: input.request.signature,
          filename: input.request.relativeFile,
          originalSource: input.source,
          tokenContext: input.tokens,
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
          ...(input.request.asset ? { assetRequire: input.request.asset.requirePath } : {}),
          ...(input.tokens
            ? { tokenModule: { source: input.tokens.importPath, module: input.tokens.module } }
            : {}),
        });
      })
      .catch(() => {
        if (!ignoreVersions) dropped += 1;
      })
      .finally(settleOne);
  }

  return {
    snapshot,
    finished,
    waitForVersions(since, timeoutMs) {
      if (versions.length > since || hasUnseenPlan() || done) {
        if (hasUnseenPlan()) planDelivered = true;
        return Promise.resolve(snapshot());
      }
      return new Promise<JobSnapshot>((resolve) => {
        const waiter: Waiter = {
          since,
          resolve: (value) => {
            if (hasUnseenPlan()) planDelivered = true;
            resolve(value);
          },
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
