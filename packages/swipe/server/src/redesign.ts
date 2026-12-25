import { extractCode, validateVersion } from './extract';
import { tokenPromptLines, type TokenContext } from './tokens';
import { createJobRunner, runDirections, withRetryNote, type Candidate, type JobSnapshot as RunnerSnapshot, type VersionJob } from './jobRunner';
import type { NexusImage } from './nexus';
import {
  buildPlanPrompt,
  buildPrompt,
  DIRECTIONS,
  parsePlanResponse,
  type PromptHistoryEntry,
  type PromptInspiration,
  type PromptOpenUi,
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
  openUi?: PromptOpenUi;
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

export type JobSnapshot = RunnerSnapshot<VersionEvent>;

export type AskFn = (prompt: string, direction: string, image?: NexusImage) => Promise<string>;

export type StartJobInput = {
  source: string;
  request: RedesignRequest;
  ask: AskFn;
  directions?: readonly string[];
  tokens?: TokenContext;
  onDrop?: (reason: string, direction: string) => void;
};

// One plan and one ask per direction, all sent at once.
export const REDESIGN_ASKS = DIRECTIONS.length + 1;

export type RedesignJob = VersionJob<VersionEvent>;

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
  const runner = createJobRunner<VersionEvent>(directions.length + 1);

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
    openUi: input.request.openUi,
    tokenLines: input.tokens ? tokenPromptLines(input.tokens) : undefined,
  });
  input
    .ask(planPrompt, 'plan', input.request.image)
    .then((reply) => {
      const parsed = parsePlanResponse(reply);
      if (parsed.type === 'question') runner.setQuestion(parsed.text);
      else runner.setPlan(parsed.text);
    })
    .catch(() => {
      // versions can still arrive without a plan
    })
    .finally(runner.settle);

  const tokenLines = input.tokens ? tokenPromptLines(input.tokens) : undefined;
  runDirections(runner, {
    directions,
    ask: (direction, retry) =>
      input.ask(
        withRetryNote(buildPrompt({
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
          openUi: input.request.openUi,
          tokenLines,
        }), retry),
        direction,
        input.request.image,
      ),
    accept: (reply, direction): Candidate<VersionEvent> => {
      const result = validateVersion({
        code: extractCode(reply),
        name: input.request.name,
        allowedImports,
        expectedSignature: input.request.signature,
        filename: input.request.relativeFile,
        originalSource: input.source,
        tokenContext: input.tokens,
      });
      if (!result.ok) return { ok: false, reason: result.reason };
      return {
        ok: true,
        version: {
          code: result.compiled,
          source: result.source,
          signature: input.request.signature,
          name: input.request.name,
          direction,
          ...(input.request.asset ? { assetRequire: input.request.asset.requirePath } : {}),
          ...(input.tokens
            ? { tokenModule: { source: input.tokens.importPath, module: input.tokens.module } }
            : {}),
        },
      };
    },
    ...(input.onDrop ? { onDrop: input.onDrop } : {}),
  });

  return runner.job;
}
