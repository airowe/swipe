import {
  MOBBIN_MCP_URL,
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

const NOT_CONNECTED_MESSAGE = "Mobbin is not connected. Run 'npx expo-swipe mobbin login'.";
const AUTH_MESSAGE = "Mobbin rejected the saved login. Run 'npx expo-swipe mobbin login' again.";
const RATE_LIMITED_MESSAGE = 'Mobbin rate limit reached. Try again later.';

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

// Returns the JSON-RPC response from a JSON or SSE body; SSE server
// notifications and requests that precede it are skipped.
export async function parseMcpResponse(response: Response): Promise<unknown> {
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  const text = await response.text();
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

// Session-expired is signalled with 404 on a request that carried a session id.
class SessionExpired extends Error {}

export async function createMobbinToolCaller(
  options: MobbinToolCallerOptions = {},
): Promise<{ callTool: MobbinToolCaller; close: () => void }> {
  const tokenPath = options.tokenPath ?? defaultMobbinTokenPath();
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const endpoint = options.endpoint ?? MOBBIN_MCP_URL;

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
      next = await refreshMobbinTokens(latest, fetchFn, now);
    } catch {
      throw new MobbinError('auth', AUTH_MESSAGE);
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

  async function post(message: JsonRpcMessage, accessToken: string): Promise<Response> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      accept: ACCEPT,
      'content-type': 'application/json',
    };
    if (sessionId !== null) headers['mcp-session-id'] = sessionId;
    try {
      return await fetchFn(endpoint, { method: 'POST', headers, body: JSON.stringify(message) });
    } catch {
      throw new MobbinError('failed', 'Could not reach Mobbin');
    }
  }

  // Sends one JSON-RPC message, refreshing the token once on 401, and maps HTTP failures.
  async function send(message: JsonRpcMessage): Promise<Response> {
    let tokens = await currentTokens();
    const sentSession = sessionId;
    let response = await post(message, tokens.accessToken);
    if (response.status === 401) {
      await discardBody(response);
      tokens = await refresh(tokens);
      response = await post(message, tokens.accessToken);
      if (response.status === 401) {
        await discardBody(response);
        throw new MobbinError('auth', AUTH_MESSAGE);
      }
    }
    if (response.status === 429) {
      await discardBody(response);
      throw new MobbinError('rate-limited', RATE_LIMITED_MESSAGE, retryAfterSeconds(response.headers.get('retry-after')));
    }
    if (response.status === 404 && sentSession !== null) {
      await discardBody(response);
      throw new SessionExpired();
    }
    if (!response.ok) {
      await discardBody(response);
      throw new MobbinError('failed', `Mobbin request failed (HTTP ${response.status})`);
    }
    return response;
  }

  async function request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const response = await send({ jsonrpc: '2.0', id: nextId++, method, params });
    const message = await parseMcpResponse(response);
    if (!isRecord(message)) throw new MobbinError('failed', 'Mobbin returned an invalid JSON-RPC response');
    if ('error' in message) throw new MobbinError('failed', rpcErrorMessage(message.error));
    return message.result;
  }

  async function initialize(): Promise<void> {
    sessionId = null;
    const response = await send({
      jsonrpc: '2.0',
      id: nextId++,
      method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
    });
    const newSessionId = response.headers.get('mcp-session-id');
    const message = await parseMcpResponse(response);
    if (isRecord(message) && 'error' in message) throw new MobbinError('failed', rpcErrorMessage(message.error));
    sessionId = newSessionId;
    await discardBody(await send({ jsonrpc: '2.0', method: 'notifications/initialized' }));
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
