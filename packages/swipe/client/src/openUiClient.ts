import { notifyPairingRejected } from './pairing';

export type OpenUiSearchInput = { query?: string; category?: string; limit?: number };

export type OpenUiSearchEntry = {
  id: string;
  title: string;
  app: string;
  category: string | null;
  tags: string[];
  description: string;
  previewUri?: string;
};

export const MAX_COMPONENT_NAME_CHARS = 40;
export const FALLBACK_COMPONENT_NAME = 'OpenUiComponent';

const SEARCH_FAILED = 'Swipe: Open UI search failed';
const PREVIEW_MIME_TYPES = ['image/png', 'image/jpeg'];
const NON_ALPHANUMERIC = /[^A-Za-z0-9]+/;
const STARTS_WITH_DIGIT = /^[0-9]/;
const DIGIT_PREFIX = 'Ui';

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

function previewUri(preview: unknown): string | undefined {
  if (!isRecord(preview) || !isString(preview.base64) || !isString(preview.mimeType)) return undefined;
  if (preview.base64 === '' || !PREVIEW_MIME_TYPES.includes(preview.mimeType)) return undefined;
  return `data:${preview.mimeType};base64,${preview.base64}`;
}

function toSearchEntry(raw: unknown): OpenUiSearchEntry | null {
  if (
    !isRecord(raw) ||
    !isString(raw.id) ||
    !isString(raw.title) ||
    !isString(raw.app) ||
    !isString(raw.description)
  ) {
    return null;
  }
  const uri = previewUri(raw.preview);
  return {
    id: raw.id,
    title: raw.title,
    app: raw.app,
    category: isString(raw.category) ? raw.category : null,
    tags: Array.isArray(raw.tags) ? raw.tags.filter(isString) : [],
    description: raw.description,
    ...(uri ? { previewUri: uri } : {}),
  };
}

export async function searchOpenUi(
  serverUrl: string,
  input: OpenUiSearchInput,
  fetchFn: typeof fetch = fetch,
  token?: string,
): Promise<OpenUiSearchEntry[]> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-swipe-token'] = token;
  const response = await fetchFn(`${serverUrl}/openui/search`, {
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
    .filter((entry): entry is OpenUiSearchEntry => entry !== null);
}

function capitalise(piece: string): string {
  return piece.charAt(0).toUpperCase() + piece.slice(1);
}

export function componentNameFromTitle(title: string): string {
  const pieces = title.split(NON_ALPHANUMERIC).filter(Boolean).map(capitalise);
  if (pieces.length === 0) return FALLBACK_COMPONENT_NAME;
  const prefix = STARTS_WITH_DIGIT.test(pieces[0]) ? DIGIT_PREFIX : '';
  if ((prefix + pieces[0]).length > MAX_COMPONENT_NAME_CHARS) {
    return (prefix + pieces[0]).slice(0, MAX_COMPONENT_NAME_CHARS);
  }
  let name = prefix;
  for (const piece of pieces) {
    if ((name + piece).length > MAX_COMPONENT_NAME_CHARS) break;
    name += piece;
  }
  return name;
}
