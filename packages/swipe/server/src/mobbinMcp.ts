import { readBoundedText } from './boundedBody';
import { withDeadline } from './deadline';
import {
  MOBBIN_MCP_URL,
  MOBBIN_REQUEST_TIMEOUT_MS,
  MobbinOAuthError,
  defaultMobbinTokenPath,
  readMobbinTokens,
  refreshMobbinTokens,
  writeMobbinTokens,
  type MobbinTokens,
} from './mobbinAuth';

const PROTOCOL_VERSION = '2025-03-26';
const CLIENT_INFO = { name: 'expo-swipe', version: '0.0.0' };
const ACCEPT = 'application/json, text/event-stream';
const REFRESH_SKEW_MS = 60_000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MAX_ERROR_TEXT_LENGTH = 500;
const MAX_RESPONSE_MB = 32;

const NOT_CONNECTED_MESSAGE = "Mobbin is not connected. Run 'npx expo-swipe mobbin login'.";
const AUTH_MESSAGE = "Mobbin rejected the saved login. Run 'npx expo-swipe mobbin login' again.";
const RATE_LIMITED_MESSAGE = 'Mobbin rate limit reached. Try again later.';
const TIMEOUT_MESSAGE = 'Mobbin did not answer in time';
const INTERRUPTED_MESSAGE = 'The connection to Mobbin broke before it finished answering';

export type MobbinErrorCode = 'not-connected' | 'auth' | 'rate-limited' | 'failed';

export class MobbinError extends Error {
  readonly code: MobbinErrorCode;
  readonly retryAfterSeconds?: number;

  constructor(code: MobbinErrorCode, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'MobbinError';
    this.code = code;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

export type MobbinToolContent = { type: string; text?: string; data?: string; mimeType?: string };
export type MobbinToolResult = { content?: MobbinToolContent[]; structuredContent?: unknown; isError?: boolean };
export type MobbinToolCaller = (name: string, args: Record<string, unknown>) => Promise<MobbinToolResult>;

export type MobbinToolCallerOptions = {
  tokenPath?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  endpoint?: string;
  timeoutMs?: number;
};

type JsonRpcMessage = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJsonRpcResponse(value: unknown): value is JsonRpcMessage {
  return isRecord(value) && !('method' in value) && ('result' in value || 'error' in value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new MobbinError('failed', 'Mobbin returned a response that is not valid JSON');
  }
}

function sseMessages(text: string): string[] {
  const events = text.replace(/\r\n?/g, '\n').split(/\n\n+/);
  const messages: string[] = [];
  for (const event of events) {
    const data: string[] = [];
    for (const line of event.split('\n')) {
      if (line === 'data' || line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length > 0) messages.push(data.join('\n'));
  }
  return messages;
}

async function readBody(response: Response): Promise<string> {
  let text: string | null;
  try {
    text = await readBoundedText(response, MAX_RESPONSE_MB * 1024 * 1024);
  } catch {
    throw new MobbinError('failed', INTERRUPTED_MESSAGE);
  }
  if (text === null) throw new MobbinError('failed', `Mobbin sent a response larger than ${MAX_RESPONSE_MB} MB`);
  return text;
}

// Returns the JSON-RPC response from a JSON or SSE body; SSE server
// notifications and requests that precede it are skipped.
export function parseMcpBody(contentTypeHeader: string | null, text: string): unknown {
  const contentType = (contentTypeHeader ?? '').split(';')[0]?.trim().toLowerCase();
  if (contentType === 'application/json') {
    const body = parseJson(text);
    const message = Array.isArray(body) ? body.find(isJsonRpcResponse) : body;
    if (!isRecord(message)) throw new MobbinError('failed', 'Mobbin returned an empty JSON-RPC response');
    return message;
  }
  if (contentType === 'text/event-stream') {
    for (const data of sseMessages(text)) {
      const message = parseJson(data);
      if (isJsonRpcResponse(message)) return message;
    }
    throw new MobbinError('failed', 'Mobbin closed the event stream without a response');
  }
  throw new MobbinError('failed', `Mobbin returned an unexpected content type (${contentType || 'none'})`);
}

function retryAfterSeconds(header: string | null): number {
  const seconds = header === null || header.trim() === '' ? Number.NaN : Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_RETRY_AFTER_SECONDS;
}

function truncate(text: string): string {
  return text.length > MAX_ERROR_TEXT_LENGTH ? `${text.slice(0, MAX_ERROR_TEXT_LENGTH)}…` : text;
}

function rpcErrorMessage(error: unknown): string {
  const message = isRecord(error) && typeof error.message === 'string' ? error.message.trim() : '';
  return message ? `Mobbin error: ${truncate(message)}` : 'Mobbin returned an error';
}

function toolErrorMessage(result: MobbinToolResult): string {
  const text = (result.content ?? [])
    .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text.trim() : ''))
    .filter((part) => part !== '')
    .join('\n');
  return text ? `Mobbin tool failed: ${truncate(text)}` : 'Mobbin tool failed';
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {}
}

// An HTTP answer whose body has already been read, so nothing after the
// request's deadline can wait on the network.
type McpReply = { status: number; ok: boolean; headers: Headers; text: string };

// Session-expired is signalled with 404 on a request that carried a session id.
class SessionExpired extends Error {}

// A refused refresh needs a new login; a refresh that failed on the way does not.
function refreshFailure(error: unknown): MobbinError {
  if (error instanceof MobbinOAuthError && !error.rejected) return new MobbinError('failed', error.message);
  return new MobbinError('auth', AUTH_MESSAGE);
}

export async function createMobbinToolCaller(
  options: MobbinToolCallerOptions = {},
): Promise<{ callTool: MobbinToolCaller; close: () => void }> {
  const tokenPath = options.tokenPath ?? defaultMobbinTokenPath();
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const endpoint = options.endpoint ?? MOBBIN_MCP_URL;
  const timeoutMs = options.timeoutMs ?? MOBBIN_REQUEST_TIMEOUT_MS;

  let nextId = 1;
  let sessionId: string | null = null;
  let session: Promise<void> | null = null;
  let refreshing: Promise<MobbinTokens> | null = null;

  function loadTokens(): MobbinTokens {
    const tokens = readMobbinTokens(tokenPath);
    if (!tokens) throw new MobbinError('not-connected', NOT_CONNECTED_MESSAGE);
    return tokens;
  }

  // Skips the refresh when the file already holds newer tokens (another call or
  // process refreshed), so a rotating refresh token is never spent twice.
  async function refreshFrom(stale: MobbinTokens): Promise<MobbinTokens> {
    const latest = loadTokens();
    if (latest.accessToken !== stale.accessToken && now() < latest.expiresAt - REFRESH_SKEW_MS) return latest;
    let next: MobbinTokens;
    try {
      next = await refreshMobbinTokens(latest, fetchFn, now, timeoutMs);
    } catch (error) {
      throw refreshFailure(error);
    }
    try {
      writeMobbinTokens(tokenPath, next);
    } catch {
      throw new MobbinError('failed', 'Could not save the refreshed Mobbin login');
    }
    return next;
  }

  // One refresh in flight at a time. The slot is cleared in a chained callback,
  // which runs after the assignment even when refreshFrom settles synchronously.
  function refresh(stale: MobbinTokens): Promise<MobbinTokens> {
    refreshing ??= refreshFrom(stale).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function currentTokens(): Promise<MobbinTokens> {
    const tokens = loadTokens();
    return now() >= tokens.expiresAt - REFRESH_SKEW_MS ? refresh(tokens) : tokens;
  }

  // One deadline covers the request and reading its body, so a stalled
  // connection or an event stream that never ends cannot hold the session or
  // any caller waiting on it.
  function post(message: JsonRpcMessage, accessToken: string): Promise<McpReply> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      accept: ACCEPT,
      'content-type': 'application/json',
    };
    if (sessionId !== null) headers['mcp-session-id'] = sessionId;
    return withDeadline(
      timeoutMs,
      async (signal) => {
        let response: Response;
        try {
          response = await fetchFn(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(message),
            redirect: 'manual',
            signal: signal as unknown as RequestInit['signal'],
          });
        } catch {
          throw new MobbinError('failed', 'Could not reach Mobbin');
        }
        const { status, ok } = response;
        if (!ok) await discardBody(response);
        return { status, ok, headers: response.headers, text: ok ? await readBody(response) : '' };
      },
      () => new MobbinError('failed', TIMEOUT_MESSAGE),
    );
  }

  // Sends one JSON-RPC message, refreshing the token once on 401, and maps HTTP failures.
  async function send(message: JsonRpcMessage): Promise<McpReply> {
    let tokens = await currentTokens();
    const sentSession = sessionId;
    let reply = await post(message, tokens.accessToken);
    if (reply.status === 401) {
      tokens = await refresh(tokens);
      reply = await post(message, tokens.accessToken);
      if (reply.status === 401) throw new MobbinError('auth', AUTH_MESSAGE);
    }
    if (reply.status === 429) {
      throw new MobbinError('rate-limited', RATE_LIMITED_MESSAGE, retryAfterSeconds(reply.headers.get('retry-after')));
    }
    if (reply.status === 404 && sentSession !== null) throw new SessionExpired();
    if (!reply.ok) throw new MobbinError('failed', `Mobbin request failed (HTTP ${reply.status})`);
    return reply;
  }

  async function request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const reply = await send({ jsonrpc: '2.0', id: nextId++, method, params });
    const message = parseMcpBody(reply.headers.get('content-type'), reply.text);
    if (!isRecord(message)) throw new MobbinError('failed', 'Mobbin returned an invalid JSON-RPC response');
    if ('error' in message) throw new MobbinError('failed', rpcErrorMessage(message.error));
    return message.result;
  }

  async function initialize(): Promise<void> {
    sessionId = null;
    const reply = await send({
      jsonrpc: '2.0',
      id: nextId++,
      method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
    });
    const message = parseMcpBody(reply.headers.get('content-type'), reply.text);
    if (isRecord(message) && 'error' in message) throw new MobbinError('failed', rpcErrorMessage(message.error));
    sessionId = reply.headers.get('mcp-session-id');
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  function ensureSession(): Promise<void> {
    session ??= initialize().catch((error: unknown) => {
      session = null;
      throw error instanceof SessionExpired ? new MobbinError('failed', 'Mobbin ended the session') : error;
    });
    return session;
  }

  async function callOnce(name: string, args: Record<string, unknown>): Promise<MobbinToolResult> {
    const ready = ensureSession();
    await ready;
    let result: unknown;
    try {
      result = await request('tools/call', { name, arguments: args });
    } catch (error) {
      // Only the first caller to see the expiry drops the session; others reuse its replacement.
      if (error instanceof SessionExpired && session === ready) session = null;
      throw error;
    }
    if (!isRecord(result)) throw new MobbinError('failed', 'Mobbin returned an invalid tool result');
    const toolResult = result as MobbinToolResult;
    if (toolResult.isError === true) throw new MobbinError('failed', toolErrorMessage(toolResult));
    return toolResult;
  }

  const callTool: MobbinToolCaller = async (name, args) => {
    try {
      return await callOnce(name, args);
    } catch (error) {
      if (!(error instanceof SessionExpired)) throw error;
    }
    try {
      return await callOnce(name, args);
    } catch (error) {
      if (error instanceof SessionExpired) throw new MobbinError('failed', 'Mobbin ended the session');
      throw error;
    }
  };

  loadTokens();
  return { callTool, close: () => {} };
}
