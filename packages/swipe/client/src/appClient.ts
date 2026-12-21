import type { AppFilesInspection } from '../../shared/app';
import { pollRedesign, type StreamEvent, type StreamOptions } from './redesignClient';
import { notifyPairingRejected } from './pairing';

export type AppStartPayload =
  | { kind: 'theme'; relativeFile: string }
  | { kind: 'navigation'; relativeFile: string; name: string; allowedImports: string[] };

function authHeaders(token?: string): Record<string, string> {
  return token ? { 'x-swipe-token': token } : {};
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

export async function inspectApp(
  serverUrl: string,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<AppFilesInspection> {
  const response = await fetchFn(`${serverUrl}/app/inspect`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: app inspect failed: ${await readError(response)}`);
  }
  return (await response.json()) as AppFilesInspection;
}

export async function startAppJob(
  serverUrl: string,
  payload: AppStartPayload,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<string> {
  const path = payload.kind === 'theme' ? '/app/theme' : '/app/navigation';
  const body =
    payload.kind === 'theme'
      ? { relativeFile: payload.relativeFile }
      : {
          relativeFile: payload.relativeFile,
          name: payload.name,
          allowedImports: payload.allowedImports,
        };
  const response = await fetchFn(`${serverUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: app job failed: ${await readError(response)}`);
  }
  const parsed = (await response.json()) as { jobId?: string };
  if (!parsed.jobId) throw new Error('Swipe: server did not return a job id');
  return parsed.jobId;
}

export async function* streamAppJob(
  input: { serverUrl: string; payload: AppStartPayload; token?: string },
  options: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const fetchFn = options.fetchFn ?? fetch;
  const jobId = await startAppJob(input.serverUrl, input.payload, fetchFn, input.token);
  let since = 0;
  let dropped = 0;
  for (;;) {
    const snapshot = await pollRedesign(input.serverUrl, jobId, since, fetchFn, input.token);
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
