import { defaultComponentFile } from '../../shared/componentFile';
import type { InsertPlacement, InsertProps } from '../../shared/insertProps';
import { buildRequireMap, evaluateComponent, evaluateModule, type ModuleMap } from './evaluate';
import { notifyPairingRejected } from './pairing';
import type { MobbinInspiration } from './referenceImage';
import {
  streamJob,
  type AttachedImage,
  type InsertAddedPayload,
  type StreamEvent,
  type StreamOptions,
  type VersionPayload,
} from './redesignClient';
import type { SwipeImpl, SwipeMeta } from './types';

export type { InsertAddedPayload } from './redesignClient';

export type InsertVersionPayload = VersionPayload & { added: InsertAddedPayload };

export type InsertStartInput = {
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  complaint: string;
  componentName: string;
  componentFile?: string;
  image?: AttachedImage;
  referenceNotes?: string;
  inspiration?: MobbinInspiration;
  openUi?: { id: string };
  reusables?: { name: string };
  luce?: { slug: string };
  placement?: InsertPlacement;
  props?: InsertProps;
};

export type InsertStreamInput = InsertStartInput & { serverUrl: string; token?: string };

const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;

export function isComponentName(name: string): boolean {
  return COMPONENT_NAME.test(name);
}

// The client cannot see the project folders, so it assumes src/ exists only
// when the parent lives there. The server makes the final call and the
// version's added.relativeFile reports where the file will actually go.
export function insertDestination(componentName: string, parentFile: string, override?: string): string {
  const chosen = override?.trim();
  if (chosen) return chosen;
  return defaultComponentFile(componentName, { parentFile, hasSrcDir: parentFile.startsWith('src/') });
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

export async function startInsert(
  serverUrl: string,
  input: InsertStartInput,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<string> {
  const response = await fetchFn(`${serverUrl}/insert`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: insert failed: ${await readError(response)}`);
  }
  const body = (await response.json()) as { jobId?: string };
  if (!body.jobId) throw new Error('Swipe: server did not return a job id');
  return body.jobId;
}

export async function* streamInsert(
  input: InsertStreamInput,
  options: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const fetchFn = options.fetchFn ?? fetch;
  const { serverUrl, token, ...request } = input;
  const jobId = await startInsert(serverUrl, request, fetchFn, token);
  yield* streamJob(serverUrl, jobId, fetchFn, token);
}

// Evaluates the new component first, then the parent with a require map that
// answers the parent's new import with that module, so the preview needs no
// file on disk.
export function evaluateInsertVersion(
  meta: SwipeMeta,
  version: VersionPayload,
  baseModulesFn: () => ModuleMap,
): SwipeImpl {
  const added = version.added;
  if (!added) throw new Error('Swipe: insert version is missing the added component');
  const base: ModuleMap = { ...baseModulesFn() };
  if (version.tokenModule) base[version.tokenModule.source] = version.tokenModule.module;
  const baseRequire = buildRequireMap(meta.imports, base, meta.requires);
  const addedExports = evaluateModule(added.code, baseRequire);
  const withAdded = buildRequireMap([], { [added.importSource]: addedExports });
  const parentRequire = (source: string) => (source === added.importSource ? withAdded(source) : baseRequire(source));
  return evaluateComponent(version.code, meta.name, parentRequire);
}
