import { buildRequireMap, evaluateComponent, type ModuleMap } from './evaluate';
import { notifyPairingRejected } from './pairing';
import { streamJob, type StreamEvent, type StreamOptions, type VersionPayload } from './redesignClient';
import type { SwipeImpl, SwipeMeta } from './types';

export type ScreenStartPayload = { prompt: string; route: string };

export type ScreenStreamInput = ScreenStartPayload & { serverUrl: string; token?: string };

const ROUTE_SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function isRouteSlug(route: string): boolean {
  return ROUTE_SLUG.test(route);
}

export function screenRoutePath(route: string): string {
  return `/${route}`;
}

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

export async function startScreen(
  serverUrl: string,
  payload: ScreenStartPayload,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<string> {
  const response = await fetchFn(`${serverUrl}/generate/screen`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ prompt: payload.prompt, route: payload.route }),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: new screen failed: ${await readError(response)}`);
  }
  const body = (await response.json()) as { jobId?: string };
  if (!body.jobId) throw new Error('Swipe: server did not return a job id');
  return body.jobId;
}

export async function* streamScreen(
  input: ScreenStreamInput,
  options: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const fetchFn = options.fetchFn ?? fetch;
  const { serverUrl, token, ...payload } = input;
  const jobId = await startScreen(serverUrl, payload, fetchFn, token);
  yield* streamJob(serverUrl, jobId, fetchFn, token);
}

// A new screen has no registered module of its own, so it borrows the root
// layout's require map: the server only allows the layout's package imports.
export function evaluateScreenVersion(
  layoutMeta: SwipeMeta | null,
  version: VersionPayload,
  baseModulesFn: () => ModuleMap,
): SwipeImpl {
  const requireFn = buildRequireMap(layoutMeta?.imports ?? [], baseModulesFn());
  return evaluateComponent(version.code, version.name, requireFn);
}
