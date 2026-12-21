import { notifyPairingRejected } from './pairing';
import type { ReferenceImage } from './referenceImage';

export type MobbinPlatform = 'ios' | 'web';

export type MobbinSearchInput = {
  query: string;
  platform: MobbinPlatform;
  limit?: number;
};

export type MobbinSearchScreen = {
  id: string;
  appName: string;
  title?: string;
  mobbinUrl: string;
  previewUri?: string;
};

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

async function postJson(
  serverUrl: string,
  path: string,
  payload: unknown,
  failure: string,
  token: string | undefined,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-swipe-token'] = token;
  const response = await fetchFn(`${serverUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`${failure}: ${await readError(response)}`);
  }
  return response.json();
}

function previewUri(preview: unknown): string | undefined {
  if (!isRecord(preview) || !isString(preview.base64) || !isString(preview.mimeType)) return undefined;
  return `data:${preview.mimeType};base64,${preview.base64}`;
}

function toSearchScreen(raw: unknown): MobbinSearchScreen | null {
  if (!isRecord(raw) || !isString(raw.id) || !isString(raw.appName) || !isString(raw.mobbinUrl)) {
    return null;
  }
  const uri = previewUri(raw.preview);
  return {
    id: raw.id,
    appName: raw.appName,
    ...(isString(raw.title) ? { title: raw.title } : {}),
    mobbinUrl: raw.mobbinUrl,
    ...(uri ? { previewUri: uri } : {}),
  };
}

const SEARCH_FAILED = 'Swipe: Mobbin search failed';
const IMAGE_FAILED = 'Swipe: Mobbin image failed';

export async function searchMobbin(
  serverUrl: string,
  input: MobbinSearchInput,
  token?: string,
  fetchFn: typeof fetch = fetch,
): Promise<MobbinSearchScreen[]> {
  const body = await postJson(serverUrl, '/mobbin/search', input, SEARCH_FAILED, token, fetchFn);
  if (!isRecord(body) || !Array.isArray(body.screens)) {
    throw new Error(`${SEARCH_FAILED}: server did not return screens`);
  }
  return body.screens
    .map(toSearchScreen)
    .filter((screen): screen is MobbinSearchScreen => screen !== null);
}

export async function fetchMobbinImage(
  serverUrl: string,
  screenId: string,
  token?: string,
  fetchFn: typeof fetch = fetch,
): Promise<ReferenceImage> {
  const body = await postJson(serverUrl, '/mobbin/image', { screenId }, IMAGE_FAILED, token, fetchFn);
  const image = isRecord(body) ? body.image : undefined;
  const inspiration = isRecord(body) ? body.inspiration : undefined;
  if (
    !isRecord(image) ||
    !isString(image.base64) ||
    !isString(image.mimeType) ||
    typeof image.width !== 'number' ||
    typeof image.height !== 'number'
  ) {
    throw new Error(`${IMAGE_FAILED}: server did not return an image`);
  }
  if (!isRecord(inspiration) || !isString(inspiration.appName) || !isString(inspiration.mobbinUrl)) {
    throw new Error(`${IMAGE_FAILED}: server did not return the source app`);
  }
  return {
    base64: image.base64,
    mimeType: image.mimeType,
    width: image.width,
    height: image.height,
    inspiration: { appName: inspiration.appName, mobbinUrl: inspiration.mobbinUrl },
  };
}
