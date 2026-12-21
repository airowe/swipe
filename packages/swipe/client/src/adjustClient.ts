import type { AdjustChange, AdjustModel } from '../../shared/adjust';
import type { PullRequestResult } from './redesignClient';
import { notifyPairingRejected } from './pairing';

export type AdjustInspectInput = {
  relativeFile: string;
  name: string;
};

export type AdjustPreviewInput = {
  serverUrl: string;
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  changes: AdjustChange[];
  token?: string;
};

export type AdjustPreviewResult = {
  ok: boolean;
  baseSource: string;
  source: string;
  code: string | null;
  applied: AdjustChange[];
  unsupported: Array<{ change: AdjustChange; reason: string }>;
  tokenModule?: { source: string; module: Record<string, unknown> };
};

export type AdjustKeepInput = AdjustPreviewInput & {
  baseSource?: string;
};

export type AdjustKeepResult = {
  file: string;
  diff: string;
  method: 'ast' | 'nexus';
  tokenUsage?: { fromTheme: number; total: number };
  pullRequest?: PullRequestResult;
};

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

function withoutServer(input: AdjustPreviewInput): Omit<AdjustPreviewInput, 'serverUrl' | 'token'> {
  const { serverUrl: _serverUrl, token: _token, ...payload } = input;
  return payload;
}

export async function fetchAdjustModel(
  serverUrl: string,
  input: AdjustInspectInput,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<AdjustModel> {
  const response = await fetchFn(`${serverUrl}/adjust/inspect`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: adjust inspect failed: ${await readError(response)}`);
  }
  const body = (await response.json()) as { model?: AdjustModel };
  if (!body.model) throw new Error('Swipe: server did not return an adjust model');
  return body.model;
}

export async function previewAdjust(
  input: AdjustPreviewInput,
  fetchFn: typeof fetch = fetch,
): Promise<AdjustPreviewResult> {
  const response = await fetchFn(`${input.serverUrl}/adjust/preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(input.token) },
    body: JSON.stringify(withoutServer(input)),
  });
  if (!response.ok) {
    notifyPairingRejected(input.serverUrl, response);
    throw new Error(`Swipe: adjust preview failed: ${await readError(response)}`);
  }
  return (await response.json()) as AdjustPreviewResult;
}

export async function keepAdjust(
  input: AdjustKeepInput,
  fetchFn: typeof fetch = fetch,
): Promise<AdjustKeepResult> {
  const response = await fetchFn(`${input.serverUrl}/adjust/keep`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(input.token) },
    body: JSON.stringify(withoutServer(input)),
  });
  if (!response.ok) {
    notifyPairingRejected(input.serverUrl, response);
    throw new Error(`Swipe: adjust keep failed: ${await readError(response)}`);
  }
  return (await response.json()) as AdjustKeepResult;
}

export type DeleteKeepInput = {
  serverUrl: string;
  relativeFile: string;
  name: string;
  token?: string;
};

export type DeleteKeepResult = { file: string; diff: string; pullRequest?: PullRequestResult };

export async function keepDelete(
  input: DeleteKeepInput,
  fetchFn: typeof fetch = fetch,
): Promise<DeleteKeepResult> {
  const response = await fetchFn(`${input.serverUrl}/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(input.token) },
    body: JSON.stringify({ relativeFile: input.relativeFile, name: input.name }),
  });
  if (!response.ok) {
    notifyPairingRejected(input.serverUrl, response);
    throw new Error(`Swipe: delete failed: ${await readError(response)}`);
  }
  return (await response.json()) as DeleteKeepResult;
}
