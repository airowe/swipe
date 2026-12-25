import { getPairing, notifyPairingRejected } from './pairing';
import type { MobbinInspiration, ReferenceImage } from './referenceImage';

export type InsertAddedPayload = {
  relativeFile: string;
  name: string;
  source: string;
  code: string;
  importSource: string;
};

export type VersionPayload = {
  index: number;
  code: string;
  source: string;
  signature: string;
  name: string;
  direction: string;
  files?: Array<{ relativeFile: string; source: string }>;
  assetRequire?: string;
  assetUri?: string;
  tokenModule?: { source: string; module: Record<string, unknown> };
  added?: InsertAddedPayload;
};

export type PullRequestResult =
  | { ok: true; number: number; url: string; branch: string }
  | { ok: false; error: string };

// New screen's Keep: whether the home screen now links to the new route.
export type HomeLinkResult = { file: string; ok: boolean; reason?: string };

export type KeepResult = {
  file: string;
  files?: string[];
  diff: string;
  tokenUsage?: { fromTheme: number; total: number };
  pullRequest?: PullRequestResult;
  link?: HomeLinkResult;
};

export type PoolStatus = {
  ready: boolean;
  warm: number;
  total: number;
  mobbin: boolean;
};

export type JobSnapshot = {
  versions: VersionPayload[];
  dropped: number;
  done: boolean;
  plan?: string | null;
  question?: string | null;
  failureReason?: string;
};

export type PromptHistoryEntry = {
  role: 'user' | 'assistant';
  text: string;
};

export type PromptVersion = {
  direction: string;
  source: string;
};

export type AttachedImage = {
  base64: string;
  mimeType: string;
};

export type RedesignStartInput = {
  serverUrl: string;
  componentId: string;
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  complaint: string;
  baseSource?: string;
  history?: PromptHistoryEntry[];
  versions?: PromptVersion[];
  image?: AttachedImage;
  addImage?: boolean;
  referenceNotes?: string;
  inspiration?: MobbinInspiration;
  openUi?: { id: string };
  token?: string;
};

export type ReferencePayload = {
  image?: AttachedImage;
  referenceNotes?: string;
  inspiration?: MobbinInspiration;
};

export function referencePayload(image: ReferenceImage | null): ReferencePayload {
  if (!image) return {};
  return {
    image: { base64: image.base64, mimeType: image.mimeType },
    ...(image.notes ? { referenceNotes: image.notes } : {}),
    ...(image.inspiration
      ? { inspiration: { appName: image.inspiration.appName, mobbinUrl: image.inspiration.mobbinUrl } }
      : {}),
  };
}

export type StreamEvent =
  | { type: 'plan'; jobId: string; plan: string }
  | { type: 'question'; jobId: string; question: string }
  | { type: 'version'; jobId: string; version: VersionPayload; readyCount: number; dropped: number }
  | { type: 'done'; jobId: string; readyCount: number; dropped: number; failureReason?: string };

export type StreamOptions = {
  fetchFn?: typeof fetch;
};

function authHeaders(token?: string): Record<string, string> {
  return token ? { 'x-swipe-token': token } : {};
}

export async function fetchSwipeToken(
  metroOrigin: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const paired = getPairing();
  if (paired) return paired.token;
  if (!metroOrigin) return null;
  try {
    const response = await fetchFn(`${metroOrigin}/swipe-token`);
    if (!response.ok) return null;
    const token = (await response.text()).trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through to the status code
  }
  return `HTTP ${response.status}`;
}

export async function startRedesign(
  input: RedesignStartInput,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const { serverUrl, token, ...payload } = input;
  const response = await fetchFn(`${serverUrl}/redesign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: redesign failed: ${await readError(response)}`);
  }
  const body = (await response.json()) as { jobId?: string };
  if (!body.jobId) throw new Error('Swipe: server did not return a job id');
  return body.jobId;
}

export async function pollRedesign(
  serverUrl: string,
  jobId: string,
  since: number,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<JobSnapshot> {
  const response = await fetchFn(`${serverUrl}/jobs/${encodeURIComponent(jobId)}?since=${since}`, {
    headers: authHeaders(token),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: polling failed: ${await readError(response)}`);
  }
  return (await response.json()) as JobSnapshot;
}

export async function fetchPoolStatus(
  serverUrl: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<PoolStatus> {
  const response = await fetchFn(`${serverUrl}/health`, { headers: authHeaders(token) });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: health failed: ${await readError(response)}`);
  }
  const body = (await response.json()) as {
    ready?: boolean;
    warm?: number;
    total?: number;
    mobbin?: unknown;
  };
  return {
    ready: body.ready !== false,
    warm: body.warm ?? 0,
    total: body.total ?? 0,
    mobbin: body.mobbin === true,
  };
}

export async function keepVersion(
  serverUrl: string,
  jobId: string,
  versionIndex: number,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<KeepResult> {
  const response = await fetchFn(`${serverUrl}/keep`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ jobId, versionIndex }),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: keep failed: ${await readError(response)}`);
  }
  return (await response.json()) as KeepResult;
}

export function doneEvent(jobId: string, readyCount: number, snapshot: JobSnapshot): StreamEvent {
  const { dropped, failureReason } = snapshot;
  return { type: 'done', jobId, readyCount, dropped, ...(failureReason ? { failureReason } : {}) };
}

export async function* streamJob(
  serverUrl: string,
  jobId: string,
  fetchFn: typeof fetch,
  token?: string,
): AsyncGenerator<StreamEvent> {
  let since = 0;
  let dropped = 0;
  let planSeen = false;
  let questionSeen = false;
  for (;;) {
    const snapshot = await pollRedesign(serverUrl, jobId, since, fetchFn, token);
    dropped = snapshot.dropped;
    if (snapshot.plan && !planSeen) {
      planSeen = true;
      yield { type: 'plan', jobId, plan: snapshot.plan };
    }
    if (snapshot.question && !questionSeen) {
      questionSeen = true;
      yield { type: 'question', jobId, question: snapshot.question };
    }
    for (const version of snapshot.versions) {
      since = Math.max(since, version.index + 1);
      yield { type: 'version', jobId, version, readyCount: since, dropped };
    }
    if (snapshot.done) {
      yield doneEvent(jobId, since, snapshot);
      return;
    }
  }
}

export async function* streamRedesign(
  input: RedesignStartInput,
  options: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const fetchFn = options.fetchFn ?? fetch;
  const jobId = await startRedesign(input, fetchFn);
  yield* streamJob(input.serverUrl, jobId, fetchFn, input.token);
}
