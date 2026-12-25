import { screenNameForRoute } from '../../shared/screenName';
import { buildRequireMap, evaluateComponent, type ModuleMap } from './evaluate';
import { notifyPairingRejected } from './pairing';
import {
  streamJob,
  type HomeLinkResult,
  type ReferencePayload,
  type StreamEvent,
  type StreamOptions,
  type VersionPayload,
} from './redesignClient';
import type { SwipeImpl, SwipeMeta } from './types';

export type ScreenStartPayload = { prompt: string; route: string; openUi?: { id: string } } & ReferencePayload;

export type ScreenStreamInput = ScreenStartPayload & { serverUrl: string; token?: string };

const ROUTE_SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function isRouteSlug(route: string): boolean {
  return ROUTE_SLUG.test(route);
}

export function screenRoutePath(route: string): string {
  return `/${route}`;
}

export type ScreenRouter = { push(href: string): void };

// Swipe does not depend on expo-router: it borrows the router the app's root
// layout already imports, which the Babel plugin records as a namespace.
export function routerFrom(layoutMeta: SwipeMeta | null): ScreenRouter | null {
  const router = layoutMeta?.imports.find((entry) => entry.source === 'expo-router')?.module.router;
  if (typeof router !== 'object' || router === null) return null;
  return typeof (router as { push?: unknown }).push === 'function' ? (router as ScreenRouter) : null;
}

const EXPO_ROUTER_LAYOUT = /(^|\/)_layout\.[jt]sx?$/;

function routerDir(layoutMeta: SwipeMeta | null): string {
  return layoutMeta?.relativeFile.replace(/\/?_layout\.[jt]sx?$/, '') || 'app';
}

// Without an Expo Router _layout file, the server registers the screen in the
// app's React Navigation root layout instead of linking a route.
export function screenKeepNote(layoutMeta: SwipeMeta | null, route: string): string {
  if (layoutMeta && !EXPO_ROUTER_LAYOUT.test(layoutMeta.relativeFile)) {
    const name = isRouteSlug(route) ? screenNameForRoute(route) : '<Name>Screen';
    return `Keep writes src/screens/${name}.tsx and registers it in ${layoutMeta.relativeFile} when it can.`;
  }
  const file = `${routerDir(layoutMeta)}/${isRouteSlug(route) ? route : '<route>'}.tsx`;
  return `Keep writes ${file} and adds a link on the home screen when it can.`;
}

export function screenLinkText(link: HomeLinkResult | undefined): string | null {
  if (!link) return null;
  if (link.ok) return `Linked from ${link.file}${link.note ? `; ${link.note}` : ''}`;
  return link.reason ? `Not linked: ${link.reason}` : `Not linked from ${link.file}`;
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
    body: JSON.stringify({
      prompt: payload.prompt,
      route: payload.route,
      ...(payload.image ? { image: payload.image } : {}),
      ...(payload.referenceNotes ? { referenceNotes: payload.referenceNotes } : {}),
      ...(payload.inspiration ? { inspiration: payload.inspiration } : {}),
      ...(payload.openUi ? { openUi: { id: payload.openUi.id } } : {}),
    }),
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
