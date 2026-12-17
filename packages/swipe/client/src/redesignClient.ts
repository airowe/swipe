export type VersionPayload = {
  index: number;
  code: string;
  signature: string;
  name: string;
  direction: string;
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
};

export type StreamEvent =
  | { type: 'version'; version: VersionPayload; readyCount: number; dropped: number }
  | { type: 'done'; readyCount: number; dropped: number };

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
      yield { type: 'version', version, readyCount: since, dropped };
    }
    if (snapshot.done) {
      yield { type: 'done', readyCount: since, dropped };
      return;
    }
  }
}
