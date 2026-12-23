import { notifyPairingRejected } from './pairing';

export type LuceSearchInput = { query?: string; limit?: number };

export type LuceSearchEntry = {
  slug: string;
  name: string;
  packageName: string;
  description: string;
  docsUrl: string;
};

const SEARCH_FAILED = 'Swipe: Luce search failed';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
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

function toSearchEntry(raw: unknown): LuceSearchEntry | null {
  if (
    !isRecord(raw) ||
    !isString(raw.slug) ||
    !isString(raw.name) ||
    !isString(raw.packageName) ||
    !isString(raw.description)
  ) {
    return null;
  }
  return {
    slug: raw.slug,
    name: raw.name,
    packageName: raw.packageName,
    description: raw.description,
    docsUrl: isString(raw.docsUrl) ? raw.docsUrl : '',
  };
}

export async function searchLuce(
  serverUrl: string,
  input: LuceSearchInput,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<LuceSearchEntry[]> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-swipe-token'] = token;
  const response = await fetchFn(`${serverUrl}/luce/search`, {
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
    .filter((entry): entry is LuceSearchEntry => entry !== null);
}
