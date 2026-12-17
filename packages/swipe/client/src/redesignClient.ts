export type VersionPayload = {
  index: number;
  code: string;
  source: string;
  signature: string;
  name: string;
  direction: string;
};

export type KeepResult = {
  file: string;
  diff: string;
};

export type PoolStatus = {
  ready: boolean;
  warm: number;
  total: number;
};

export type JobSnapshot = {
  versions: VersionPayload[];
  dropped: number;
  done: boolean;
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
};

export type StreamEvent =
  | { type: 'version'; jobId: string; version: VersionPayload; readyCount: number; dropped: number }
  | { type: 'done'; jobId: string; readyCount: number; dropped: number };

export type StreamOptions = {
  fetchFn?: typeof fetch;
};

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
  const { serverUrl, ...payload } = input;
  const response = await fetchFn(`${serverUrl}/redesign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Swipe: redesign failed: ${await readError(response)}`);
  const body = (await response.json()) as { jobId?: string };
  if (!body.jobId) throw new Error('Swipe: server did not return a job id');
  return body.jobId;
}

export async function pollRedesign(
  serverUrl: string,
  jobId: string,
  since: number,
  fetchFn: typeof fetch = fetch,
): Promise<JobSnapshot> {
  const response = await fetchFn(`${serverUrl}/jobs/${encodeURIComponent(jobId)}?since=${since}`);
  if (!response.ok) throw new Error(`Swipe: polling failed: ${await readError(response)}`);
  return (await response.json()) as JobSnapshot;
}

export async function fetchPoolStatus(
  serverUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<PoolStatus> {
  const response = await fetchFn(`${serverUrl}/health`);
  if (!response.ok) throw new Error(`Swipe: health failed: ${await readError(response)}`);
  const body = (await response.json()) as { ready?: boolean; warm?: number; total?: number };
  return { ready: body.ready !== false, warm: body.warm ?? 0, total: body.total ?? 0 };
}

export async function keepVersion(
  serverUrl: string,
  jobId: string,
  versionIndex: number,
  fetchFn: typeof fetch = fetch,
): Promise<KeepResult> {
  const response = await fetchFn(`${serverUrl}/keep`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jobId, versionIndex }),
  });
  if (!response.ok) throw new Error(`Swipe: keep failed: ${await readError(response)}`);
  return (await response.json()) as KeepResult;
}

export async function* streamRedesign(
  input: RedesignStartInput,
  options: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const fetchFn = options.fetchFn ?? fetch;
  const jobId = await startRedesign(input, fetchFn);
  let since = 0;
  let dropped = 0;
  for (;;) {
    const snapshot = await pollRedesign(input.serverUrl, jobId, since, fetchFn);
    dropped = snapshot.dropped;
    for (const version of snapshot.versions) {
      since = Math.max(since, version.index + 1);
      yield { type: 'version', jobId, version, readyCount: since, dropped };
    }
    if (snapshot.done) {
      yield { type: 'done', jobId, readyCount: since, dropped };
      return;
    }
  }
}
