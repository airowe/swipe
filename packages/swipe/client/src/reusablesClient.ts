import { notifyPairingRejected } from './pairing';

export type ReusablesKind = 'component' | 'block';

export type ReusablesSearchInput = { query?: string; kind?: ReusablesKind; limit?: number };

export type ReusablesSearchEntry = {
  name: string;
  title: string;
  kind: ReusablesKind;
  description: string;
  dependencies: string[];
  docsUrl: string;
};

const SEARCH_FAILED = 'Swipe: Reusables search failed';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isKind(value: unknown): value is ReusablesKind {
  return value === 'component' || value === 'block';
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

function toSearchEntry(raw: unknown): ReusablesSearchEntry | null {
  if (
    !isRecord(raw) ||
    !isString(raw.name) ||
    !isString(raw.title) ||
    !isString(raw.description) ||
    !isKind(raw.kind)
  ) {
    return null;
  }
  return {
    name: raw.name,
    title: raw.title,
    kind: raw.kind,
    description: raw.description,
    dependencies: Array.isArray(raw.dependencies) ? raw.dependencies.filter(isString) : [],
    docsUrl: isString(raw.docsUrl) ? raw.docsUrl : '',
  };
}

export async function searchReusables(
  serverUrl: string,
  input: ReusablesSearchInput,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<ReusablesSearchEntry[]> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-swipe-token'] = token;
  const response = await fetchFn(`${serverUrl}/reusables/search`, {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`${SEARCH_FAILED}: ${await readError(response)}`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.entries)) {
    throw new Error(`${SEARCH_FAILED}: server did not return entries`);
  }
  return body.entries
    .map(toSearchEntry)
    .filter((entry): entry is ReusablesSearchEntry => entry !== null);
}
