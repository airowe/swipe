import { pngDimensions } from './linkScreenshot';

export type FigmaLink = {
  url: string;
  fileKey: string;
  key: string;
  nodeId: string;
};

export type FigmaLinkErrorCode = 'missing-node' | 'invalid-node';

export type FigmaLinkParse =
  | { ok: true; link: FigmaLink }
  | { ok: false; code: FigmaLinkErrorCode; message: string }
  | null;

export const FIGMA_FRAME_LINK_MESSAGE =
  'Copy a link to a specific frame in Figma (right-click the frame and choose "Copy link to selection").';

const FIGMA_HOSTS = new Set(['figma.com', 'www.figma.com', 'embed.figma.com']);
const FILE_KEY = /^[0-9A-Za-z]{10,128}$/;
const FILE_TYPE = /^[a-z][a-z0-9-]*$/;
const NODE_ID = /^(\d+)[-:](\d+)$/;

export function parseFigmaLink(raw: string): FigmaLinkParse {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  if (!FIGMA_HOSTS.has(host)) return null;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const [fileType, fileKey, ...rest] = segments;
  if (!FILE_TYPE.test(fileType) || !FILE_KEY.test(fileKey)) return null;
  let key = fileKey;
  if (rest[0] === 'branch' && rest[1] && FILE_KEY.test(rest[1])) key = rest[1];
  const nodeRaw = url.searchParams.get('node-id');
  if (nodeRaw === null || nodeRaw.trim() === '') {
    return { ok: false, code: 'missing-node', message: FIGMA_FRAME_LINK_MESSAGE };
  }
  const match = NODE_ID.exec(nodeRaw.trim());
  if (!match) {
    return { ok: false, code: 'invalid-node', message: FIGMA_FRAME_LINK_MESSAGE };
  }
  return {
    ok: true,
    link: {
      url: trimmed,
      fileKey,
      key,
      nodeId: `${match[1]}:${match[2]}`,
    },
  };
}


export type FigmaErrorCode =
  | 'missing-token'
  | 'token-rejected'
  | 'no-access'
  | 'frame-not-found'
  | 'rate-limited'
  | 'timeout'
  | 'invalid-url'
  | 'too-large'
  | 'not-an-image'
  | 'failed';

export class FigmaError extends Error {
  readonly code: FigmaErrorCode;

  constructor(code: FigmaErrorCode, message: string) {
    super(message);
    this.name = 'FigmaError';
    this.code = code;
  }
}

export const FIGMA_TOKEN_MISSING_MESSAGE =
  'Figma links need a Figma access token on the Mac running the Swipe server. Set FIGMA_TOKEN (or pass --figma-token-file <path> to npx expo-swipe).';

export function redactToken(text: string, token: string | undefined): string {
  if (!token) return text;
  return text.split(token).join('[redacted]');
}

function truncateDetail(text: string, max = 200): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

function errorDetail(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { err?: unknown; message?: unknown };
    if (typeof parsed.err === 'string' && parsed.err.trim()) return parsed.err;
    if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message;
  } catch {
    // plain text body
  }
  return bodyText;
}

export function figmaHttpError(
  status: number,
  bodyText: string,
  token: string | undefined,
  retryAfter?: string | null,
): FigmaError {
  const detail = redactToken(truncateDetail(errorDetail(bodyText)), token);
  if (status === 401 || (status === 403 && /token|unauthor|invalid|expired/i.test(detail))) {
    return new FigmaError(
      'token-rejected',
      'Figma rejected the access token. Check that FIGMA_TOKEN is a valid personal access token with the file_content:read scope and has not expired.',
    );
  }
  if (status === 403) {
    return new FigmaError(
      'no-access',
      'This Figma token does not have access to that file. Use a file the token can open, or check its file_content:read scope.',
    );
  }
  if (status === 404) {
    return new FigmaError(
      'frame-not-found',
      'That Figma frame was not found. Copy a fresh link to the frame from Figma and try again.',
    );
  }
  if (status === 429) {
    const seconds = retryAfter ? Number.parseInt(retryAfter, 10) : Number.NaN;
    const wait = Number.isFinite(seconds) && seconds > 0 ? `Try again in ${seconds}s.` : 'Try again in a minute.';
    return new FigmaError('rate-limited', `Figma is rate limiting requests for this token. ${wait}`);
  }
  const suffix = detail ? `: ${detail}` : ` (HTTP ${status})`;
  return new FigmaError('failed', `Could not load that Figma frame from Figma${suffix}`);
}

export function figmaNetworkError(
  error: unknown,
  token: string | undefined,
  timeoutMs: number,
): FigmaError {
  const caught = error as { name?: string; code?: string; message?: string };
  if (caught?.name === 'AbortError' || caught?.name === 'TimeoutError' || caught?.code === 'ETIMEDOUT') {
    return new FigmaError(
      'timeout',
      `Figma took too long to respond (timed out after ${Math.round(timeoutMs / 1000)}s). Try again.`,
    );
  }
  const detail = redactToken(truncateDetail(caught?.message ?? String(error)), token);
  return new FigmaError('failed', `Could not load that Figma frame from Figma${detail ? `: ${detail}` : '.'}`);
}

export type FigmaColor = { r?: number; g?: number; b?: number; a?: number };

export type FigmaPaint = {
  type?: string;
  visible?: boolean;
  opacity?: number;
  color?: FigmaColor;
};

export type FigmaEffect = {
  type?: string;
  visible?: boolean;
  radius?: number;
  spread?: number;
  offset?: { x?: number; y?: number };
  color?: FigmaColor;
};

export type FigmaTypeStyle = {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  lineHeightPx?: number;
  letterSpacing?: number;
};

export type FigmaNode = {
  id?: string;
  type?: string;
  name?: string;
  visible?: boolean;
  opacity?: number;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  cornerRadius?: number;
  rectangleCornerRadii?: number[];
  effects?: FigmaEffect[];
  layoutMode?: string;
  itemSpacing?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  absoluteBoundingBox?: { width?: number; height?: number };
  characters?: string;
  style?: FigmaTypeStyle;
  children?: FigmaNode[];
};

export type SummaryLimits = {
  maxDepth?: number;
  maxNodes?: number;
  maxWords?: number;
};

const DEFAULT_MAX_DEPTH = 4;
const DEFAULT_MAX_NODES = 60;
const DEFAULT_MAX_WORDS = 240;
const MAX_NAME_CHARS = 60;
const MAX_TEXT_CHARS = 80;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function hexChannel(value: number): string {
  return Math.round(clamp01(value) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

export function colorToHex(color: FigmaColor | undefined, opacity = 1): string {
  const alpha = clamp01((color?.a ?? 1) * clamp01(opacity));
  const rgb = `${hexChannel(color?.r ?? 0)}${hexChannel(color?.g ?? 0)}${hexChannel(color?.b ?? 0)}`;
  return alpha >= 0.999 ? `#${rgb}` : `#${rgb}${hexChannel(alpha)}`;
}

function cleanText(value: string, max: number): string {
  const cleaned = value
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

function solidFills(paints: FigmaPaint[] | undefined): string[] {
  if (!paints) return [];
  const colors: string[] = [];
  for (const paint of paints) {
    if (paint.visible === false) continue;
    if (paint.type !== 'SOLID' || !paint.color) continue;
    colors.push(colorToHex(paint.color, paint.opacity ?? 1));
  }
  return colors;
}

function effectLines(effects: FigmaEffect[] | undefined): string[] {
  if (!effects) return [];
  const lines: string[] = [];
  for (const effect of effects) {
    if (effect.visible === false) continue;
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      const kind = effect.type === 'DROP_SHADOW' ? 'drop' : 'inner';
      const x = Math.round(effect.offset?.x ?? 0);
      const y = Math.round(effect.offset?.y ?? 0);
      const radius = Math.round(effect.radius ?? 0);
      const spread = Math.round(effect.spread ?? 0);
      lines.push(`shadow ${kind} ${x} ${y} ${radius} ${spread} ${colorToHex(effect.color)}`);
    } else if (effect.type === 'LAYER_BLUR') {
      lines.push(`blur ${Math.round(effect.radius ?? 0)}`);
    } else if (effect.type === 'BACKGROUND_BLUR') {
      lines.push(`background blur ${Math.round(effect.radius ?? 0)}`);
    }
  }
  return lines;
}

function paddingAttr(node: FigmaNode): string | null {
  const top = node.paddingTop ?? 0;
  const right = node.paddingRight ?? 0;
  const bottom = node.paddingBottom ?? 0;
  const left = node.paddingLeft ?? 0;
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return null;
  if (top === right && right === bottom && bottom === left) return `padding ${top}`;
  return `padding ${top}/${right}/${bottom}/${left}`;
}

function nodeLine(node: FigmaNode): string {
  const type = (node.type ?? 'NODE').toUpperCase();
  const name = cleanText(node.name ?? 'Unnamed', MAX_NAME_CHARS);
  const attrs: string[] = [];
  const box = node.absoluteBoundingBox;
  if (typeof box?.width === 'number' && typeof box?.height === 'number') {
    attrs.push(`size ${Math.round(box.width)}x${Math.round(box.height)}`);
  }
  const layout = node.layoutMode && node.layoutMode !== 'NONE' ? node.layoutMode.toLowerCase() : null;
  if (layout) attrs.push(`layout ${layout}`);
  if (typeof node.itemSpacing === 'number' && layout) attrs.push(`gap ${node.itemSpacing}`);
  const padding = paddingAttr(node);
  if (padding) attrs.push(padding);
  if (typeof node.cornerRadius === 'number' && node.cornerRadius > 0) {
    attrs.push(`radius ${node.cornerRadius}`);
  } else if (node.rectangleCornerRadii?.some((value) => value > 0)) {
    attrs.push(`radius ${node.rectangleCornerRadii.join('/')}`);
  }
  const fills = solidFills(node.fills);
  if (fills.length === 1) attrs.push(`fill ${fills[0]}`);
  else if (fills.length > 1) attrs.push(`fills ${fills.join(', ')}`);
  const strokes = solidFills(node.strokes);
  if (strokes.length > 0) {
    const weight = typeof node.strokeWeight === 'number' ? ` ${node.strokeWeight}px` : '';
    attrs.push(`stroke ${strokes.join(', ')}${weight}`);
  }
  attrs.push(...effectLines(node.effects));
  if (typeof node.opacity === 'number' && node.opacity < 1) attrs.push(`opacity ${node.opacity}`);
  if (type === 'TEXT') {
    if (typeof node.characters === 'string' && node.characters.trim()) {
      attrs.push(`text "${cleanText(node.characters, MAX_TEXT_CHARS)}"`);
    }
    const style = node.style;
    if (style) {
      const family = style.fontFamily ? cleanText(style.fontFamily, 30) : '';
      const size = typeof style.fontSize === 'number' ? `${style.fontSize}px` : '';
      const weight = typeof style.fontWeight === 'number' ? `weight ${style.fontWeight}` : '';
      const font = ['font', family, size, weight].filter(Boolean).join(' ');
      if (font !== 'font') attrs.push(font);
      if (typeof style.lineHeightPx === 'number') attrs.push(`line-height ${style.lineHeightPx}`);
      if (typeof style.letterSpacing === 'number' && style.letterSpacing !== 0) {
        attrs.push(`letter-spacing ${style.letterSpacing}`);
      }
    }
  }
  return attrs.length > 0 ? `${type} "${name}": ${attrs.join(', ')}` : `${type} "${name}"`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function summarizeFigmaNode(root: FigmaNode, limits: SummaryLimits = {}): string {
  const maxDepth = limits.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxNodes = limits.maxNodes ?? DEFAULT_MAX_NODES;
  const maxWords = limits.maxWords ?? DEFAULT_MAX_WORDS;
  const lines: string[] = [];
  let nodes = 0;
  let words = 0;
  let truncated = false;

  const visit = (node: FigmaNode, depth: number): void => {
    if (truncated) return;
    if (node.visible === false) return;
    if (depth > maxDepth || nodes >= maxNodes) {
      truncated = true;
      return;
    }
    const line = `${'  '.repeat(depth)}${nodeLine(node)}`;
    const lineWords = countWords(line);
    if (words + lineWords > maxWords) {
      truncated = true;
      return;
    }
    lines.push(line);
    words += lineWords;
    nodes += 1;
    for (const child of node.children ?? []) {
      visit(child, depth + 1);
      if (truncated) return;
    }
  };

  visit(root, 0);
  if (truncated) lines.push('… (summary truncated)');
  return lines.join('\n');
}

export type FigmaFrameResult = {
  url: string;
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  durationMs: number;
  notes?: string;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type FigmaFrameInput = {
  link: FigmaLink;
  token: string | undefined;
  fetchFn?: FetchLike;
  timeoutMs?: number;
  maxImageBytes?: number;
  log?: (line: string) => void;
  now?: () => number;
};

const FIGMA_API = 'https://api.figma.com';
const DEFAULT_FIGMA_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function tooLargeError(maxBytes: number): FigmaError {
  const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  return new FigmaError('too-large', `The Figma frame image is too large (max ${mb} MB).`);
}

async function fetchWithTimeout(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  token: string | undefined,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, { ...init, signal: controller.signal as unknown as RequestInit['signal'] });
    // The body arrives after the headers and gets the same time again.
    timer.refresh().unref();
    return response;
  } catch (error) {
    clearTimeout(timer);
    if (error instanceof FigmaError) throw error;
    throw figmaNetworkError(error, token, timeoutMs);
  }
}

async function readFigmaJson(
  response: Response,
  token: string | undefined,
  timeoutMs: number,
): Promise<unknown> {
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw figmaHttpError(response.status, text, token, response.headers.get('retry-after'));
  }
  try {
    return await response.json();
  } catch (error) {
    throw figmaNetworkError(error, token, timeoutMs);
  }
}

async function readBoundedImage(response: Response, maxBytes: number): Promise<Buffer> {
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!contentType.startsWith('image/')) {
    await response.body?.cancel().catch(() => {});
    throw new FigmaError('not-an-image', 'Figma returned something that is not an image.');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw figmaHttpError(response.status, '', undefined);
  }
  const lengthHeader = response.headers.get('content-length');
  if (lengthHeader && Number.parseInt(lengthHeader, 10) > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw tooLargeError(maxBytes);
  }
  const body = response.body;
  if (!body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw tooLargeError(maxBytes);
    return buffer;
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLargeError(maxBytes);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

// A followed redirect would carry the token to whatever host it names.
function apiRequest(token: string): RequestInit {
  return { headers: { 'X-Figma-Token': token, Accept: 'application/json' }, redirect: 'manual' };
}

export async function fetchFigmaFrame(input: FigmaFrameInput): Promise<FigmaFrameResult> {
  const token = input.token?.trim();
  if (!token) throw new FigmaError('missing-token', FIGMA_TOKEN_MISSING_MESSAGE);
  const fetchFn: FetchLike = input.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = input.timeoutMs ?? DEFAULT_FIGMA_TIMEOUT_MS;
  const maxImageBytes = input.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const now = input.now ?? Date.now;
  const { link } = input;
  const started = now();

  const imagesUrl = `${FIGMA_API}/v1/images/${encodeURIComponent(link.key)}?${new URLSearchParams({
    ids: link.nodeId,
    format: 'png',
    scale: '2',
  }).toString()}`;
  const imageResponse = await fetchWithTimeout(
    fetchFn,
    imagesUrl,
    apiRequest(token),
    timeoutMs,
    token,
  );
  const imagesBody = (await readFigmaJson(imageResponse, token, timeoutMs)) as {
    err?: unknown;
    images?: Record<string, unknown>;
  };
  if (typeof imagesBody?.err === 'string' && imagesBody.err.trim()) {
    throw new FigmaError(
      'failed',
      `Could not load that Figma frame from Figma: ${redactToken(truncateDetail(imagesBody.err), token)}`,
    );
  }
  const rawImageUrl = imagesBody?.images?.[link.nodeId];
  if (typeof rawImageUrl !== 'string' || !rawImageUrl) {
    throw new FigmaError(
      'frame-not-found',
      'That Figma frame was not found or could not be rendered. Copy a fresh link to the frame from Figma and try again.',
    );
  }
  let imageUrl: URL;
  try {
    imageUrl = new URL(rawImageUrl);
  } catch {
    throw new FigmaError('invalid-url', 'Figma returned an image link that is not https, so it was not loaded.');
  }
  if (imageUrl.protocol !== 'https:') {
    throw new FigmaError('invalid-url', 'Figma returned an image link that is not https, so it was not loaded.');
  }
  const imageFetch = await fetchWithTimeout(
    fetchFn,
    imageUrl.toString(),
    { headers: { Accept: 'image/png' } },
    timeoutMs,
    token,
  );
  const contentType = (imageFetch.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (imageFetch.ok && !contentType.startsWith('image/')) {
    await imageFetch.body?.cancel().catch(() => {});
    throw new FigmaError('not-an-image', 'Figma returned something that is not an image.');
  }
  if (!imageFetch.ok) {
    const text = await imageFetch.text().catch(() => '');
    throw figmaHttpError(imageFetch.status, text, token, imageFetch.headers.get('retry-after'));
  }
  const bytes = await readBoundedImage(imageFetch, maxImageBytes).catch((error: unknown) => {
    throw error instanceof FigmaError ? error : figmaNetworkError(error, token, timeoutMs);
  });
  const dims = pngDimensions(bytes);
  if (!dims) {
    throw new FigmaError('failed', 'Figma did not return a PNG image for that frame.');
  }
  const imageMs = Math.max(0, now() - started);

  let notes: string | undefined;
  let nodesMs = 0;
  const nodesStarted = now();
  try {
    const nodesUrl = `${FIGMA_API}/v1/files/${encodeURIComponent(link.key)}/nodes?${new URLSearchParams({
      ids: link.nodeId,
    }).toString()}`;
    const nodesResponse = await fetchWithTimeout(
      fetchFn,
      nodesUrl,
      apiRequest(token),
      timeoutMs,
      token,
    );
    const nodesBody = (await readFigmaJson(nodesResponse, token, timeoutMs)) as {
      err?: unknown;
      nodes?: Record<string, { document?: FigmaNode } | null>;
    };
    if (!(typeof nodesBody?.err === 'string' && nodesBody.err.trim())) {
      const document = nodesBody?.nodes?.[link.nodeId]?.document;
      if (document && typeof document === 'object') {
        const summary = summarizeFigmaNode(document);
        if (summary.trim()) notes = summary;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    input.log?.(
      redactToken(`[swipe] figma: node details unavailable (${truncateDetail(message, 160)})`, token),
    );
  }
  nodesMs = Math.max(0, now() - nodesStarted);

  const durationMs = Math.max(0, now() - started);
  input.log?.(
    redactToken(
      `[swipe] figma: file=${link.fileKey} node=${link.nodeId} image=${imageMs}ms nodes=${nodesMs}ms bytes=${bytes.length} dims=${dims.width}x${dims.height} notes=${notes?.length ?? 0}`,
      token,
    ),
  );
  return {
    url: link.url,
    base64: bytes.toString('base64'),
    mimeType: contentType || 'image/png',
    width: dims.width,
    height: dims.height,
    durationMs,
    ...(notes ? { notes } : {}),
  };
}
