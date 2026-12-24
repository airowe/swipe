import type { ReferenceImage } from './referenceImage';
import { notifyPairingRejected } from './pairing';

export type LinkMessage = {
  url: string;
  rest: string;
};

const UNAUTHORIZED = 'unauthorized';
const LINK_PATTERN = /[a-z][a-z0-9+.-]*:\/\/[^\s]+/i;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"]$/;
const OPENING_BRACKET: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

function trimLink(link: string): string {
  let url = link;
  while (TRAILING_PUNCTUATION.test(url)) {
    const last = url.slice(-1);
    const opening = OPENING_BRACKET[last];
    if (opening && count(url, opening) >= count(url, last)) break;
    url = url.slice(0, -1);
  }
  return url;
}

export function parseLinkMessage(text: string): LinkMessage | null {
  const match = LINK_PATTERN.exec(text);
  if (!match) return null;
  const url = trimLink(match[0]);
  if (!url) return null;
  return { url, rest: text.replace(match[0], '').trim() };
}

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '') || url;
  } catch {
    return url;
  }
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

export async function fetchLinkScreenshot(
  serverUrl: string,
  url: string,
  token?: string,
  fetchFn: typeof fetch = fetch,
): Promise<ReferenceImage> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-swipe-token'] = token;
  const response = await fetchFn(`${serverUrl}/screenshot`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    const message = await readError(response);
    // /screenshot also answers 401 when Figma refuses its own token.
    if (message === UNAUTHORIZED) notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: link failed: ${message}`);
  }
  const body = (await response.json()) as {
    image?: { base64?: unknown; mimeType?: unknown; width?: unknown; height?: unknown };
    notes?: unknown;
  };
  const image = body.image;
  if (
    !image ||
    typeof image.base64 !== 'string' ||
    typeof image.mimeType !== 'string' ||
    typeof image.width !== 'number' ||
    typeof image.height !== 'number'
  ) {
    throw new Error('Swipe: link failed: server did not return an image');
  }
  return {
    base64: image.base64,
    mimeType: image.mimeType,
    width: image.width,
    height: image.height,
    ...(typeof body.notes === 'string' && body.notes.length > 0 ? { notes: body.notes } : {}),
  };
}
