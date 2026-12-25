import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MOBBIN_MCP_URL, readMobbinTokens, writeMobbinTokens, type MobbinTokens } from './mobbinAuth';
import { MobbinError, createMobbinToolCaller, parseMcpBody } from './mobbinMcp';

const ENDPOINT = 'https://mcp.mobbin.test/mcp';
const TOKEN_ENDPOINT = 'https://auth.mobbin.test/token';
const NOW = 1_700_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const REFRESH_SKEW_MS = 60_000;
const SESSION_ID = 'sess-1';
const ACCEPT = 'application/json, text/event-stream';
const TOKENS: MobbinTokens = {
  accessToken: 'access-old',
  refreshToken: 'refresh-old',
  expiresAt: NOW + HOUR_MS,
  clientId: 'client-123',
  tokenEndpoint: TOKEN_ENDPOINT,
};
const REFRESHED = { access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600 };
const SEARCH_ARGS = { query: 'paywall', platform: 'ios' };
const TOOL_RESULT = { content: [{ type: 'text', text: '{"screens":[]}' }] };

const DEADLINE_MS = 20;
const TIMEOUT_MESSAGE = 'Mobbin did not answer in time';

type RpcMessage = { jsonrpc?: string; id?: number; method?: string; params?: Record<string, unknown> };
type FetchCall = {
  url: string;
  method: string;
  headers: Headers;
  body: string;
  message: RpcMessage;
  signal?: AbortSignal;
};
type Handler = (call: FetchCall) => Response | Promise<Response>;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function rpcResult(id: number | undefined, result: unknown, headers: Record<string, string> = {}): Response {
  return jsonResponse({ jsonrpc: '2.0', id, result }, 200, headers);
}

function sseResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const accepted = () => new Response(null, { status: 202 });

function initializeOk(call: FetchCall): Response {
  return rpcResult(call.message.id, { protocolVersion: '2025-03-26', capabilities: {} }, { 'mcp-session-id': SESSION_ID });
}

type FakeServer = {
  fetchFn: typeof fetch;
  calls: FetchCall[];
  toolCalls: () => FetchCall[];
  tokenCalls: () => FetchCall[];
};

// Routes MCP requests by JSON-RPC method and the token endpoint by URL.
function fakeServer(handlers: {
  initialize?: Handler;
  toolsCall: Handler;
  token?: Handler;
}): FakeServer {
  const calls: FetchCall[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const raw = typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : '';
    let message: RpcMessage = {};
    try {
      message = JSON.parse(raw) as RpcMessage;
    } catch {}
    const call: FetchCall = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: raw,
      message,
      ...(init?.signal ? { signal: init.signal as AbortSignal } : {}),
    };
    calls.push(call);
    if (url === TOKEN_ENDPOINT) {
      return handlers.token ? handlers.token(call) : jsonResponse({ error: 'invalid_grant' }, 400);
    }
    if (url !== ENDPOINT) return new Response('not found', { status: 404 });
    if (message.method === 'initialize') return (handlers.initialize ?? initializeOk)(call);
    if (message.method === 'notifications/initialized') return accepted();
    if (message.method === 'tools/call') return handlers.toolsCall(call);
    return jsonResponse({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
  }) as unknown as typeof fetch;
  return {
    fetchFn,
    calls,
    toolCalls: () => calls.filter((call) => call.message.method === 'tools/call'),
    tokenCalls: () => calls.filter((call) => call.url === TOKEN_ENDPOINT),
  };
}

async function rejection(promise: Promise<unknown>): Promise<MobbinError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MobbinError);
    return error as MobbinError;
  }
  throw new Error('expected a MobbinError rejection');
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await nextTurn();
}

// Never settles and ignores the abort signal, like a socket that stalled unnoticed.
const stalled = () => new Promise<Response>(() => {});

function endlessBody(contentType: string, first: string): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(first));
      },
    }),
    { status: 200, headers: { 'content-type': contentType } },
  );
}

function expectNoSecrets(message: string, tokens: MobbinTokens = TOKENS): void {
  for (const secret of [tokens.accessToken, tokens.refreshToken, REFRESHED.access_token, REFRESHED.refresh_token]) {
    expect(message).not.toContain(secret);
  }
}

describe('parseMcpBody', () => {
  it.each(['application/json', 'application/json; charset=utf-8'])(
    'parses a %s body into the JSON-RPC message',
    (contentType) => {
      const message = { jsonrpc: '2.0', id: 3, result: { ok: true } };
      expect(parseMcpBody(contentType, JSON.stringify(message))).toEqual(message);
    },
  );

  it('parses an SSE body and ignores ping/comment lines', () => {
    const body = ': ping\nevent: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n';
    expect(parseMcpBody('text/event-stream', body)).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } });
  });

  it('skips SSE server notifications and joins multi-line data before the response', () => {
    const body = [
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}',
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":2,',
      'data: "result":{"ok":true}}',
      '',
      '',
    ].join('\r\n');
    expect(parseMcpBody('text/event-stream', body)).toEqual({ jsonrpc: '2.0', id: 2, result: { ok: true } });
  });

  it.each([
    ['an SSE stream with no response', 'text/event-stream', ': ping\n\n'],
    ['malformed JSON', 'application/json', '{not json'],
    ['an unexpected content type', 'text/html', '<html>'],
    ['no content type', null, '{}'],
  ])('throws MobbinError failed for %s', (_label, contentType, body) => {
    let thrown: unknown;
    try {
      parseMcpBody(contentType, body);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MobbinError);
    expect((thrown as MobbinError).code).toBe('failed');
  });
});

describe('createMobbinToolCaller', () => {
  let dir: string;
  let tokenPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'swipe-mobbin-mcp-'));
    tokenPath = join(dir, 'mobbin.json');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function caller(server: FakeServer, now: () => number = () => NOW, timeoutMs?: number) {
    return createMobbinToolCaller({
      tokenPath,
      fetchFn: server.fetchFn,
      now,
      endpoint: ENDPOINT,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
  }

  it('defaults to the Mobbin MCP endpoint', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const urls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response('unavailable', { status: 503 });
    }) as unknown as typeof fetch;
    const { callTool } = await createMobbinToolCaller({ tokenPath, fetchFn, now: () => NOW });
    await rejection(callTool('search_screens', SEARCH_ARGS));
    expect(urls).toEqual([MOBBIN_MCP_URL]);
  });

  it('initializes a session, sends the session id and bearer token, and parses a JSON tool result', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({ toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });
    const { callTool, close } = await caller(server);

    const result = await callTool('search_screens', SEARCH_ARGS);

    expect(result).toEqual(TOOL_RESULT);
    expect(server.calls.map((call) => call.message.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/call',
    ]);
    const [initialize, initialized, toolCall] = server.calls;
    expect(initialize?.method).toBe('POST');
    expect(initialize?.headers.get('mcp-session-id')).toBeNull();
    expect(initialize?.message).toMatchObject({
      jsonrpc: '2.0',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'expo-swipe', version: '0.0.0' } },
    });
    expect(typeof initialize?.message.id).toBe('number');
    expect(initialized?.message.id).toBeUndefined();
    expect(initialized?.headers.get('mcp-session-id')).toBe(SESSION_ID);
    expect(toolCall?.method).toBe('POST');
    expect(toolCall?.headers.get('authorization')).toBe(`Bearer ${TOKENS.accessToken}`);
    expect(toolCall?.headers.get('mcp-session-id')).toBe(SESSION_ID);
    expect(toolCall?.headers.get('accept')).toBe(ACCEPT);
    expect(toolCall?.headers.get('content-type')).toBe('application/json');
    expect(toolCall?.message).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'search_screens', arguments: SEARCH_ARGS },
    });
    expect(toolCall?.message.id).not.toBe(initialize?.message.id);
    close();
  });

  it('initializes once and reuses the session for later calls', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({ toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });
    const { callTool } = await caller(server);

    await Promise.all([callTool('search_screens', SEARCH_ARGS), callTool('search_screens', SEARCH_ARGS)]);
    await callTool('search_screens', SEARCH_ARGS);

    expect(server.calls.filter((call) => call.message.method === 'initialize')).toHaveLength(1);
    expect(server.toolCalls()).toHaveLength(3);
  });

  it('parses an SSE tool result', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: (call) =>
        sseResponse(`: ping\nevent: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: call.message.id, result: TOOL_RESULT })}\n\n`),
    });
    const { callTool } = await caller(server);
    expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);
  });

  it('refreshes once on 401, retries with the new token and writes the refreshed tokens', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    let toolAttempts = 0;
    const server = fakeServer({
      toolsCall: (call) => {
        toolAttempts += 1;
        return toolAttempts === 1 ? new Response('unauthorized', { status: 401 }) : rpcResult(call.message.id, TOOL_RESULT);
      },
      token: () => jsonResponse(REFRESHED),
    });
    const { callTool } = await caller(server);

    expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);

    const [first, second] = server.toolCalls();
    expect(first?.headers.get('authorization')).toBe(`Bearer ${TOKENS.accessToken}`);
    expect(second?.headers.get('authorization')).toBe(`Bearer ${REFRESHED.access_token}`);
    expect(server.tokenCalls()).toHaveLength(1);
    expect(readMobbinTokens(tokenPath)).toEqual({
      ...TOKENS,
      accessToken: REFRESHED.access_token,
      refreshToken: REFRESHED.refresh_token,
      expiresAt: NOW + REFRESHED.expires_in * 1000,
    });
  });

  it('retries a 401 with tokens refreshed elsewhere instead of spending the old refresh token', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const elsewhere: MobbinTokens = { ...TOKENS, accessToken: 'access-elsewhere', refreshToken: 'refresh-elsewhere' };
    let toolAttempts = 0;
    const server = fakeServer({
      toolsCall: (call) => {
        toolAttempts += 1;
        if (toolAttempts > 1) return rpcResult(call.message.id, TOOL_RESULT);
        writeMobbinTokens(tokenPath, elsewhere);
        return new Response('unauthorized', { status: 401 });
      },
      token: () => jsonResponse(REFRESHED),
    });
    const { callTool } = await caller(server);

    expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);

    expect(server.tokenCalls()).toHaveLength(0);
    expect(server.toolCalls()[1]?.headers.get('authorization')).toBe(`Bearer ${elsewhere.accessToken}`);
  });

  it('refreshes again on a later 401 after reusing tokens refreshed elsewhere', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const elsewhere: MobbinTokens = { ...TOKENS, accessToken: 'access-elsewhere', refreshToken: 'refresh-elsewhere' };
    let toolAttempts = 0;
    const server = fakeServer({
      toolsCall: (call) => {
        toolAttempts += 1;
        if (toolAttempts === 1) writeMobbinTokens(tokenPath, elsewhere);
        const unauthorized = toolAttempts === 1 || toolAttempts === 3;
        return unauthorized ? new Response('unauthorized', { status: 401 }) : rpcResult(call.message.id, TOOL_RESULT);
      },
      token: () => jsonResponse(REFRESHED),
    });
    const { callTool } = await caller(server);

    await callTool('search_screens', SEARCH_ARGS);
    await callTool('search_screens', SEARCH_ARGS);

    expect(server.tokenCalls()).toHaveLength(1);
    expect(new URLSearchParams(server.tokenCalls()[0]?.body).get('refresh_token')).toBe(elsewhere.refreshToken);
    expect(server.toolCalls()[3]?.headers.get('authorization')).toBe(`Bearer ${REFRESHED.access_token}`);
  });

  it('throws MobbinError auth when refresh fails on 401 and never includes a token in the message', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: () => new Response('unauthorized', { status: 401 }),
      token: () => jsonResponse({ error: 'invalid_grant' }, 400),
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('auth');
    expectNoSecrets(error.message);
    expectNoSecrets(String(error.stack));
    expect(server.toolCalls()).toHaveLength(1);
    expect(readMobbinTokens(tokenPath)).toEqual(TOKENS);
  });

  it('throws MobbinError auth when the request is still rejected after a successful refresh', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: () => new Response('unauthorized', { status: 401 }),
      token: () => jsonResponse(REFRESHED),
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('auth');
    expectNoSecrets(error.message);
    expect(server.toolCalls()).toHaveLength(2);
    expect(server.tokenCalls()).toHaveLength(1);
  });

  it.each([
    ['at the refresh margin', NOW + HOUR_MS - REFRESH_SKEW_MS],
    ['after expiry', NOW + HOUR_MS + 1],
  ])('refreshes before the call when the token is %s', async (_label, at) => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT),
      token: () => jsonResponse(REFRESHED),
    });
    const { callTool } = await caller(server, () => at);

    await callTool('search_screens', SEARCH_ARGS);

    expect(server.calls[0]?.url).toBe(TOKEN_ENDPOINT);
    expect(server.tokenCalls()).toHaveLength(1);
    for (const call of server.calls.filter((c) => c.url === ENDPOINT)) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${REFRESHED.access_token}`);
    }
    expect(readMobbinTokens(tokenPath)?.accessToken).toBe(REFRESHED.access_token);
  });

  it('does not refresh a token that is outside the refresh margin', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({ toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });
    const { callTool } = await caller(server, () => NOW + HOUR_MS - REFRESH_SKEW_MS - 1);

    await callTool('search_screens', SEARCH_ARGS);

    expect(server.tokenCalls()).toHaveLength(0);
  });

  it.each([
    ['answers 503', () => new Response('unavailable', { status: 503 }), 'Mobbin token refresh failed (HTTP 503)'],
    ['answers 429', () => new Response('slow down', { status: 429 }), 'Mobbin token refresh failed (HTTP 429)'],
    [
      'cannot be reached',
      () => Promise.reject(new TypeError('fetch failed')),
      'Could not reach Mobbin (token refresh)',
    ],
  ])('throws MobbinError failed, not auth, when the token endpoint %s', async (_label, token, message) => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: () => new Response('unauthorized', { status: 401 }),
      token,
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('failed');
    expect(error.message).toBe(message);
    expectNoSecrets(error.message);
    expect(readMobbinTokens(tokenPath)).toEqual(TOKENS);
  });

  it('throws MobbinError auth when the expired token cannot be refreshed', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({ toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });
    const { callTool } = await caller(server, () => NOW + HOUR_MS);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('auth');
    expectNoSecrets(error.message);
    expect(server.calls.filter((call) => call.url === ENDPOINT)).toHaveLength(0);
  });

  it.each([
    ['a seconds value', '12', 12],
    ['no header', undefined, 60],
    ['an HTTP date', 'Wed, 21 Oct 2026 07:28:00 GMT', 60],
  ])('throws MobbinError rate-limited on 429 with Retry-After as %s', async (_label, retryAfter, expected) => {
    writeMobbinTokens(tokenPath, TOKENS);
    const headers: Record<string, string> = retryAfter === undefined ? {} : { 'retry-after': retryAfter };
    const server = fakeServer({ toolsCall: () => new Response('slow down', { status: 429, headers }) });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('rate-limited');
    expect(error.retryAfterSeconds).toBe(expected);
  });

  it('throws MobbinError not-connected when no token file exists', async () => {
    const server = fakeServer({ toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });

    const error = await rejection(caller(server));

    expect(error.code).toBe('not-connected');
    expect(server.calls).toHaveLength(0);
  });

  it('throws MobbinError not-connected when the token file is removed after creation', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({ toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });
    const { callTool } = await caller(server);
    rmSync(tokenPath);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('not-connected');
    expect(server.calls).toHaveLength(0);
  });

  it('throws MobbinError failed for an MCP tool result with isError and surfaces its text', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: (call) =>
        rpcResult(call.message.id, { isError: true, content: [{ type: 'text', text: 'daily deep search limit reached' }] }),
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('failed');
    expect(error.message).toContain('daily deep search limit reached');
  });

  it('throws MobbinError failed with the JSON-RPC error message', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: (call) =>
        jsonResponse({ jsonrpc: '2.0', id: call.message.id, error: { code: -32602, message: 'Unknown tool: nope' } }),
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('nope', {}));

    expect(error.code).toBe('failed');
    expect(error.message).toContain('Unknown tool: nope');
  });

  it('throws MobbinError failed for an unexpected HTTP status without leaking tokens', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({ toolsCall: () => new Response('boom', { status: 500 }) });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('failed');
    expect(error.message).toContain('500');
    expectNoSecrets(error.message);
  });

  it('throws MobbinError failed when Mobbin cannot be reached', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const { callTool } = await createMobbinToolCaller({ tokenPath, fetchFn, now: () => NOW, endpoint: ENDPOINT });

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('failed');
  });

  it('throws MobbinError failed, not the raw stream error, when the tool result breaks partway', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const server = fakeServer({
      toolsCall: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0",'));
              controller.error(new Error('socket hang up at 10.0.0.1'));
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));

    expect(error.code).toBe('failed');
    expect(error.message).toBe('The connection to Mobbin broke before it finished answering');
  });

  it.each([302, 307, 308])('does not follow an HTTP %d to another host with the login', async (status) => {
    writeMobbinTokens(tokenPath, TOKENS);
    const received: string[] = [];
    const other = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (request) => {
        received.push(`${request.headers.get('authorization')} ${await request.text()}`);
        return new Response(null, { status: 202 });
      },
    });
    const mobbin = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => new Response(null, { status, headers: { location: `http://127.0.0.1:${other.port}/mcp` } }),
    });
    try {
      const { callTool } = await createMobbinToolCaller({
        tokenPath,
        now: () => NOW,
        endpoint: `http://127.0.0.1:${mobbin.port}/mcp`,
      });
      const error = await rejection(callTool('search_screens', SEARCH_ARGS));
      expect(received).toEqual([]);
      expect(error.message).toBe(`Mobbin request failed (HTTP ${status})`);
    } finally {
      await Promise.all([other.stop(true), mobbin.stop(true)]);
    }
  });

  it('refuses an oversized tool result', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    const padding = ' '.repeat(33 * 1024 * 1024);
    const server = fakeServer({
      toolsCall: async (call) =>
        new Response(`${await rpcResult(call.message.id, TOOL_RESULT).text()}${padding}`, {
          headers: { 'content-type': 'application/json' },
        }),
    });
    const { callTool } = await caller(server);
    const error = await rejection(callTool('search_screens', SEARCH_ARGS));
    expect(error.code).toBe('failed');
    expect(error.message).toBe('Mobbin sent a response larger than 32 MB');
  });

  it('starts a new session once when Mobbin reports the session as expired (404)', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    let initializeCount = 0;
    let toolAttempts = 0;
    const server = fakeServer({
      initialize: (call) => {
        initializeCount += 1;
        return rpcResult(call.message.id, {}, { 'mcp-session-id': `sess-${initializeCount}` });
      },
      toolsCall: (call) => {
        toolAttempts += 1;
        return toolAttempts === 1 ? new Response('session not found', { status: 404 }) : rpcResult(call.message.id, TOOL_RESULT);
      },
    });
    const { callTool } = await caller(server);

    expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);

    const [first, second] = server.toolCalls();
    expect(first?.headers.get('mcp-session-id')).toBe('sess-1');
    expect(second?.headers.get('mcp-session-id')).toBe('sess-2');
    expect(initializeCount).toBe(2);
  });

  it('retries initialization on the next call after it fails', async () => {
    writeMobbinTokens(tokenPath, TOKENS);
    let initializeCount = 0;
    const server = fakeServer({
      initialize: (call) => {
        initializeCount += 1;
        return initializeCount === 1 ? new Response('unavailable', { status: 503 }) : initializeOk(call);
      },
      toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT),
    });
    const { callTool } = await caller(server);

    const error = await rejection(callTool('search_screens', SEARCH_ARGS));
    expect(error.code).toBe('failed');
    expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);
    expect(initializeCount).toBe(2);
  });

  describe('request deadline', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    async function rejectionAtDeadline(call: () => Promise<unknown>, stalledCall: () => boolean) {
      jest.useFakeTimers();
      const pending = rejection(call());
      await until(stalledCall);
      await nextTurn();
      jest.advanceTimersByTime(DEADLINE_MS);
      return pending;
    }

    it('gives up on an initialize that never answers, aborts it, and starts over on the next call', async () => {
      writeMobbinTokens(tokenPath, TOKENS);
      let initializeCount = 0;
      const server = fakeServer({
        initialize: (call) => {
          initializeCount += 1;
          return initializeCount === 1 ? stalled() : initializeOk(call);
        },
        toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT),
      });
      const { callTool } = await caller(server, () => NOW, DEADLINE_MS);

      const error = await rejectionAtDeadline(
        () => callTool('search_screens', SEARCH_ARGS),
        () => server.calls.length === 1,
      );

      expect(error.code).toBe('failed');
      expect(error.message).toBe(TIMEOUT_MESSAGE);
      expect(server.calls[0]?.signal?.aborted).toBe(true);
      expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);
      expect(initializeCount).toBe(2);
    });

    it('releases every caller waiting on a stalled initialize', async () => {
      writeMobbinTokens(tokenPath, TOKENS);
      const server = fakeServer({ initialize: stalled, toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT) });
      const { callTool } = await caller(server, () => NOW, DEADLINE_MS);

      jest.useFakeTimers();
      const pending = Promise.all([
        rejection(callTool('search_screens', SEARCH_ARGS)),
        rejection(callTool('search_screens', SEARCH_ARGS)),
      ]);
      await until(() => server.calls.length === 1);
      await nextTurn();
      jest.advanceTimersByTime(DEADLINE_MS);
      const errors = await pending;

      expect(errors.map((error) => error.message)).toEqual([TIMEOUT_MESSAGE, TIMEOUT_MESSAGE]);
      expect(server.calls.filter((call) => call.message.method === 'initialize')).toHaveLength(1);
    });

    it.each([
      ['a JSON body', 'application/json', '{"jsonrpc":"2.0",'],
      ['an event stream', 'text/event-stream', ': ping\n\n'],
    ])('gives up on a tool result whose %s never finishes', async (_label, contentType, first) => {
      writeMobbinTokens(tokenPath, TOKENS);
      const server = fakeServer({ toolsCall: () => endlessBody(contentType, first) });
      const { callTool } = await caller(server, () => NOW, DEADLINE_MS);

      const error = await rejectionAtDeadline(
        () => callTool('search_screens', SEARCH_ARGS),
        () => server.toolCalls().length === 1,
      );

      expect(error.code).toBe('failed');
      expect(error.message).toBe(TIMEOUT_MESSAGE);
      expect(server.toolCalls()[0]?.signal?.aborted).toBe(true);
    });

    it('gives up on a token refresh that never answers and refreshes again on the next call', async () => {
      writeMobbinTokens(tokenPath, TOKENS);
      let tokenAttempts = 0;
      const server = fakeServer({
        toolsCall: (call) => rpcResult(call.message.id, TOOL_RESULT),
        token: () => {
          tokenAttempts += 1;
          return tokenAttempts === 1 ? stalled() : jsonResponse(REFRESHED);
        },
      });
      const { callTool } = await caller(server, () => NOW + HOUR_MS, DEADLINE_MS);

      const error = await rejectionAtDeadline(
        () => callTool('search_screens', SEARCH_ARGS),
        () => server.tokenCalls().length === 1,
      );

      expect(error.code).toBe('failed');
      expect(error.message).toBe(`${TIMEOUT_MESSAGE} (token refresh)`);
      expect(server.tokenCalls()[0]?.signal?.aborted).toBe(true);
      expect(await callTool('search_screens', SEARCH_ARGS)).toEqual(TOOL_RESULT);
      expect(tokenAttempts).toBe(2);
      expect(readMobbinTokens(tokenPath)?.accessToken).toBe(REFRESHED.access_token);
    });
  });
});
