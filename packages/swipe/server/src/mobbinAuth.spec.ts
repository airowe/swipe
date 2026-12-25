import { request as httpRequest } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  MOBBIN_MCP_URL,
  MobbinOAuthError,
  clearMobbinTokens,
  createPkcePair,
  defaultMobbinTokenPath,
  discoverMobbinOAuth,
  exchangeMobbinCode,
  loginMobbin,
  readMobbinTokens,
  refreshMobbinTokens,
  registerMobbinClient,
  writeMobbinTokens,
  type MobbinOAuthMetadata,
  type MobbinTokens,
} from './mobbinAuth';

const PROTECTED_RESOURCE_URL = 'https://api.mobbin.com/.well-known/oauth-protected-resource/mcp';
const AUTH_SERVER = 'https://auth.mobbin.test';
const AUTH_SERVER_METADATA_URL = `${AUTH_SERVER}/.well-known/oauth-authorization-server`;
const METADATA: MobbinOAuthMetadata = {
  authorizationEndpoint: `${AUTH_SERVER}/authorize`,
  tokenEndpoint: `${AUTH_SERVER}/token`,
  registrationEndpoint: `${AUTH_SERVER}/register`,
};
const CLIENT_ID = 'client-123';
const REDIRECT_URI = 'http://127.0.0.1:4567/callback';
const NOW = 1_700_000_000_000;
const EXPIRES_IN_SECONDS = 3600;
const TOKENS: MobbinTokens = {
  accessToken: 'access-abc',
  refreshToken: 'refresh-abc',
  expiresAt: NOW + EXPIRES_IN_SECONDS * 1000,
  clientId: CLIENT_ID,
  tokenEndpoint: METADATA.tokenEndpoint,
};

type FetchCall = { url: string; method: string; headers: Headers; body: string };
type Route = (call: FetchCall) => Response;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fakeFetch(routes: Record<string, Route>): { fetchFn: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const call: FetchCall = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : '',
    };
    calls.push(call);
    const route = routes[url];
    if (!route) return new Response('not found', { status: 404 });
    return route(call);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

function oauthServerRoutes(tokenBody: Record<string, unknown>): Record<string, Route> {
  return {
    [PROTECTED_RESOURCE_URL]: () => jsonResponse({ resource: MOBBIN_MCP_URL, authorization_servers: [AUTH_SERVER] }),
    [AUTH_SERVER_METADATA_URL]: () =>
      jsonResponse({
        issuer: AUTH_SERVER,
        authorization_endpoint: METADATA.authorizationEndpoint,
        token_endpoint: METADATA.tokenEndpoint,
        registration_endpoint: METADATA.registrationEndpoint,
      }),
    [METADATA.registrationEndpoint]: () => jsonResponse({ client_id: CLIENT_ID }, 201),
    [METADATA.tokenEndpoint]: () => jsonResponse(tokenBody),
  };
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swipe-mobbin-auth-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('MOBBIN_MCP_URL', () => {
  it('points at the hosted Mobbin MCP server', () => {
    expect(MOBBIN_MCP_URL).toBe('https://api.mobbin.com/mcp');
  });
});

describe('defaultMobbinTokenPath', () => {
  it('uses SWIPE_MOBBIN_TOKEN_FILE when set', () => {
    expect(defaultMobbinTokenPath({ SWIPE_MOBBIN_TOKEN_FILE: '/custom/mobbin.json' })).toBe('/custom/mobbin.json');
  });

  it('falls back to ~/.swipe/mobbin.json', () => {
    expect(defaultMobbinTokenPath({})).toBe(join(homedir(), '.swipe', 'mobbin.json'));
  });
});

describe('token storage', () => {
  it('stores tokens with 0600 file mode and 0700 folder mode, and clears them', () => {
    const path = join(dir, 'nested', 'mobbin.json');
    writeMobbinTokens(path, TOKENS);

    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    expect(readMobbinTokens(path)).toEqual(TOKENS);

    expect(clearMobbinTokens(path)).toBe(true);
    expect(clearMobbinTokens(path)).toBe(false);
    expect(readMobbinTokens(path)).toBeNull();
  });

  it('keeps 0600 when overwriting existing tokens', () => {
    const path = join(dir, 'mobbin.json');
    writeMobbinTokens(path, TOKENS);
    const updated = { ...TOKENS, accessToken: 'access-def' };
    writeMobbinTokens(path, updated);

    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readMobbinTokens(path)).toEqual(updated);
  });

  it.each([
    ['not JSON', '{oops'],
    ['missing fields', JSON.stringify({ accessToken: 'a' })],
    ['wrong field types', JSON.stringify({ ...TOKENS, expiresAt: 'soon' })],
  ])('returns null for a token file with %s', async (_name, contents) => {
    const path = join(dir, 'mobbin.json');
    await Bun.write(path, contents);
    expect(readMobbinTokens(path)).toBeNull();
  });
});

describe('createPkcePair', () => {
  it('derives the RFC 7636 S256 challenge', () => {
    // RFC 7636 Appendix B test vector.
    expect(createPkcePair('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk').challenge).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('generates a random 43-character base64url verifier by default', () => {
    const first = createPkcePair();
    const second = createPkcePair();
    expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.verifier).not.toBe(second.verifier);
  });
});

describe('discoverMobbinOAuth', () => {
  it('discovers protected-resource metadata then authorization-server metadata', async () => {
    const { fetchFn, calls } = fakeFetch(oauthServerRoutes({}));
    const metadata = await discoverMobbinOAuth(fetchFn);

    expect(calls.map((call) => call.url)).toEqual([PROTECTED_RESOURCE_URL, AUTH_SERVER_METADATA_URL]);
    expect(metadata).toEqual(METADATA);
  });

  it('rejects when the server lists no authorization server', async () => {
    const { fetchFn } = fakeFetch({ [PROTECTED_RESOURCE_URL]: () => jsonResponse({ authorization_servers: [] }) });
    await expect(discoverMobbinOAuth(fetchFn)).rejects.toThrow(/authorization server/i);
  });

  it('rejects endpoints that are not https', async () => {
    const routes = oauthServerRoutes({});
    routes[AUTH_SERVER_METADATA_URL] = () =>
      jsonResponse({
        authorization_endpoint: METADATA.authorizationEndpoint,
        token_endpoint: 'http://auth.mobbin.test/token',
        registration_endpoint: METADATA.registrationEndpoint,
      });
    const { fetchFn } = fakeFetch(routes);
    await expect(discoverMobbinOAuth(fetchFn)).rejects.toThrow(/https/i);
  });
});

describe('registerMobbinClient', () => {
  it('registers a public client with Dynamic Client Registration', async () => {
    const { fetchFn, calls } = fakeFetch(oauthServerRoutes({}));
    const clientId = await registerMobbinClient(METADATA, REDIRECT_URI, fetchFn);

    expect(clientId).toBe(CLIENT_ID);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(METADATA.registrationEndpoint);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(calls[0].body)).toEqual({
      client_name: 'expo-swipe',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });

  it('rejects when registration fails', async () => {
    const { fetchFn } = fakeFetch({
      [METADATA.registrationEndpoint]: () => jsonResponse({ error: 'invalid_client_metadata' }, 400),
    });
    await expect(registerMobbinClient(METADATA, REDIRECT_URI, fetchFn)).rejects.toThrow(/invalid_client_metadata/);
  });
});

describe('exchangeMobbinCode', () => {
  it('exchanges an authorization code and converts expires_in to expiresAt', async () => {
    const { fetchFn, calls } = fakeFetch(
      oauthServerRoutes({ access_token: 'access-abc', refresh_token: 'refresh-abc', expires_in: EXPIRES_IN_SECONDS }),
    );
    const tokens = await exchangeMobbinCode(
      {
        code: 'code-xyz',
        verifier: 'verifier-xyz',
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        tokenEndpoint: METADATA.tokenEndpoint,
      },
      fetchFn,
      () => NOW,
    );

    expect(tokens).toEqual(TOKENS);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(METADATA.tokenEndpoint);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    const form = new URLSearchParams(calls[0].body);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('code-xyz');
    expect(form.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(form.get('client_id')).toBe(CLIENT_ID);
    expect(form.get('code_verifier')).toBe('verifier-xyz');
    expect(form.get('resource')).toBe(MOBBIN_MCP_URL);
  });

  it('rejects without echoing the request when the token endpoint fails', async () => {
    const { fetchFn } = fakeFetch({
      [METADATA.tokenEndpoint]: () => jsonResponse({ error: 'invalid_grant' }, 400),
    });
    const attempt = exchangeMobbinCode(
      {
        code: 'secret-code',
        verifier: 'secret-verifier',
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        tokenEndpoint: METADATA.tokenEndpoint,
      },
      fetchFn,
      () => NOW,
    );
    const error = await attempt.then(
      () => null,
      (caught: unknown) => caught as Error,
    );
    expect(error?.message).toMatch(/invalid_grant/);
    expect(error?.message).not.toContain('secret-code');
    expect(error?.message).not.toContain('secret-verifier');
  });
});

describe('refreshMobbinTokens', () => {
  it('refreshes tokens and keeps the old refresh token when the response omits it', async () => {
    const later = NOW + 10_000;
    const { fetchFn, calls } = fakeFetch(
      oauthServerRoutes({ access_token: 'access-new', expires_in: EXPIRES_IN_SECONDS }),
    );
    const refreshed = await refreshMobbinTokens(TOKENS, fetchFn, () => later);

    expect(refreshed).toEqual({
      ...TOKENS,
      accessToken: 'access-new',
      expiresAt: later + EXPIRES_IN_SECONDS * 1000,
    });
    const form = new URLSearchParams(calls[0].body);
    expect(calls[0].url).toBe(TOKENS.tokenEndpoint);
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe(TOKENS.refreshToken);
    expect(form.get('client_id')).toBe(CLIENT_ID);
    expect(form.get('resource')).toBe(MOBBIN_MCP_URL);
  });

  it('uses a rotated refresh token when the response includes one', async () => {
    const { fetchFn } = fakeFetch(
      oauthServerRoutes({ access_token: 'access-new', refresh_token: 'refresh-new', expires_in: EXPIRES_IN_SECONDS }),
    );
    const refreshed = await refreshMobbinTokens(TOKENS, fetchFn, () => NOW);
    expect(refreshed.refreshToken).toBe('refresh-new');
  });

  // `rejected` means Mobbin refused the login itself, so logging in again is the fix.
  it.each([
    ['a 400 invalid_grant', () => jsonResponse({ error: 'invalid_grant' }, 400), true],
    ['a 401 invalid_client', () => jsonResponse({ error: 'invalid_client' }, 401), true],
    ['a 503', () => new Response('unavailable', { status: 503 }), false],
    ['a 429', () => new Response('slow down', { status: 429 }), false],
    ['a 408', () => new Response('timeout', { status: 408 }), false],
    ['a 200 without an access token', () => jsonResponse({}), false],
  ])('marks a refresh that gets %s as rejected=%p', async (_label, route, rejected) => {
    const { fetchFn } = fakeFetch({ [METADATA.tokenEndpoint]: route });
    const error = await caught(refreshMobbinTokens(TOKENS, fetchFn, () => NOW));
    expect(error).toBeInstanceOf(MobbinOAuthError);
    expect((error as MobbinOAuthError).rejected).toBe(rejected);
    expect((error as Error).message).not.toContain(TOKENS.refreshToken);
  });

  it('marks a refresh that cannot reach Mobbin as not rejected', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const error = await caught(refreshMobbinTokens(TOKENS, fetchFn, () => NOW));
    expect(error).toBeInstanceOf(MobbinOAuthError);
    expect((error as MobbinOAuthError).rejected).toBe(false);
    expect((error as Error).message).toBe('Could not reach Mobbin (token refresh)');
  });

  it('marks a missing refresh token as rejected without calling Mobbin', async () => {
    const { fetchFn, calls } = fakeFetch(oauthServerRoutes({}));
    const error = await caught(refreshMobbinTokens({ ...TOKENS, refreshToken: '' }, fetchFn, () => NOW));
    expect(error).toBeInstanceOf(MobbinOAuthError);
    expect((error as MobbinOAuthError).rejected).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected the promise to reject');
    },
    (error: unknown) => error,
  );
}

describe('OAuth responses from an unexpected server', () => {
  const EXCHANGE_INPUT = { code: 'code-xyz', verifier: 'verifier-xyz', clientId: CLIENT_ID, redirectUri: REDIRECT_URI };

  it.each([
    ['client registration', (url: string) => registerMobbinClient({ ...METADATA, registrationEndpoint: url }, REDIRECT_URI)],
    ['token exchange', (url: string) => exchangeMobbinCode({ ...EXCHANGE_INPUT, tokenEndpoint: url })],
    ['token refresh', (url: string) => refreshMobbinTokens({ ...TOKENS, tokenEndpoint: url })],
  ])('%s does not repeat its body to a redirect target', async (action, step) => {
    const received: string[] = [];
    const other = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (request) => {
        received.push(await request.text());
        return jsonResponse({ access_token: 'access-other', client_id: 'client-other' });
      },
    });
    const mobbin = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${other.port}/` } }),
    });
    try {
      const error = await caught(step(`http://127.0.0.1:${mobbin.port}/`));
      expect(received).toEqual([]);
      expect(error).toBeInstanceOf(MobbinOAuthError);
      expect((error as Error).message).toBe(`Mobbin ${action} failed (HTTP 307)`);
      expect((error as MobbinOAuthError).rejected).toBe(false);
    } finally {
      await Promise.all([other.stop(true), mobbin.stop(true)]);
    }
  });

  it('ignores an oversized token response', async () => {
    const padding = ' '.repeat(1024 * 1024);
    const { fetchFn } = fakeFetch({
      [METADATA.tokenEndpoint]: () => new Response(`{"access_token":"access-new"}${padding}`),
    });
    const error = await caught(refreshMobbinTokens(TOKENS, fetchFn, () => NOW));
    expect(error).toBeInstanceOf(MobbinOAuthError);
    expect((error as Error).message).toBe('Mobbin token refresh returned no access token');
  });
});

describe('OAuth request deadline', () => {
  const DEADLINE_MS = 20;
  const EXCHANGE_INPUT = {
    code: 'code-xyz',
    verifier: 'verifier-xyz',
    clientId: CLIENT_ID,
    redirectUri: REDIRECT_URI,
    tokenEndpoint: METADATA.tokenEndpoint,
  };

  type Step = (fetchFn: typeof fetch) => Promise<unknown>;
  const steps: Array<[string, Step]> = [
    ['resource discovery', (fetchFn) => discoverMobbinOAuth(fetchFn, DEADLINE_MS)],
    ['client registration', (fetchFn) => registerMobbinClient(METADATA, REDIRECT_URI, fetchFn, DEADLINE_MS)],
    ['token exchange', (fetchFn) => exchangeMobbinCode(EXCHANGE_INPUT, fetchFn, () => NOW, DEADLINE_MS)],
    ['token refresh', (fetchFn) => refreshMobbinTokens(TOKENS, fetchFn, () => NOW, DEADLINE_MS)],
  ];

  // Ignores the abort signal, like a stalled socket the runtime has not noticed.
  function stalledFetch(): { fetchFn: typeof fetch; signals: AbortSignal[] } {
    const signals: AbortSignal[] = [];
    const fetchFn = ((_input: string | URL | Request, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal as AbortSignal);
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    return { fetchFn, signals };
  }

  function endlessBodyFetch(): typeof fetch {
    return (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"access_token":'));
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;
  }

  it.each(steps)('%s gives up when Mobbin never answers and aborts the request', async (action, step) => {
    const { fetchFn, signals } = stalledFetch();
    const error = await caught(step(fetchFn));
    expect(error).toBeInstanceOf(MobbinOAuthError);
    expect((error as Error).message).toBe(`Mobbin did not answer in time (${action})`);
    expect((error as MobbinOAuthError).rejected).toBe(false);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it.each(steps)('%s gives up when the response body never finishes', async (action, step) => {
    const error = await caught(step(endlessBodyFetch()));
    expect(error).toBeInstanceOf(MobbinOAuthError);
    expect((error as Error).message).toBe(`Mobbin did not answer in time (${action})`);
  });
});

describe('loginMobbin', () => {
  const TOKEN_RESPONSE = { access_token: 'access-abc', refresh_token: 'refresh-abc', expires_in: EXPIRES_IN_SECONDS };

  function callbackUrl(authorizeUrl: string, params: Record<string, string>): string {
    const redirect = new URL(new URL(authorizeUrl).searchParams.get('redirect_uri') ?? '');
    for (const [key, value] of Object.entries(params)) redirect.searchParams.set(key, value);
    return redirect.href;
  }

  it('login rejects a callback with a wrong state and writes no tokens', async () => {
    const path = join(dir, 'mobbin.json');
    const { fetchFn } = fakeFetch(oauthServerRoutes(TOKEN_RESPONSE));
    const login = loginMobbin({
      tokenPath: path,
      fetchFn,
      openBrowser: () => {},
      timeoutMs: 5000,
      onAuthorizeUrl: async (url) => {
        await fetch(callbackUrl(url, { code: 'abc', state: 'wrong' }));
      },
    });

    await expect(login).rejects.toThrow(/state/i);
    expect(readMobbinTokens(path)).toBeNull();
  });

  it('login completes the loopback flow and writes tokens', async () => {
    const path = join(dir, 'mobbin.json');
    const { fetchFn, calls } = fakeFetch(oauthServerRoutes(TOKEN_RESPONSE));
    let authorizeUrl = '';
    let callbackStatus = 0;
    const tokens = await loginMobbin({
      tokenPath: path,
      fetchFn,
      now: () => NOW,
      openBrowser: () => {},
      timeoutMs: 5000,
      onAuthorizeUrl: async (url) => {
        authorizeUrl = url;
        const state = new URL(url).searchParams.get('state') ?? '';
        const response = await fetch(callbackUrl(url, { code: 'abc', state }));
        callbackStatus = response.status;
      },
    });

    expect(tokens).toEqual(TOKENS);
    expect(readMobbinTokens(path)).toEqual(tokens);
    expect(callbackStatus).toBe(200);

    const authorize = new URL(authorizeUrl);
    expect(`${authorize.origin}${authorize.pathname}`).toBe(METADATA.authorizationEndpoint);
    const params = authorize.searchParams;
    expect(params.get('response_type')).toBe('code');
    expect(params.get('client_id')).toBe(CLIENT_ID);
    expect(params.get('scope')).toBe('openid');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(params.get('state')).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(params.get('resource')).toBe(MOBBIN_MCP_URL);

    const tokenCall = calls.find((call) => call.url === METADATA.tokenEndpoint);
    const form = new URLSearchParams(tokenCall?.body ?? '');
    expect(form.get('code')).toBe('abc');
    expect(form.get('redirect_uri')).toBe(params.get('redirect_uri'));
    expect(createPkcePair(form.get('code_verifier') ?? '').challenge).toBe(params.get('code_challenge') ?? '');
  });

  it('login rejects when the authorization server returns an error', async () => {
    const path = join(dir, 'mobbin.json');
    const { fetchFn } = fakeFetch(oauthServerRoutes(TOKEN_RESPONSE));
    const login = loginMobbin({
      tokenPath: path,
      fetchFn,
      openBrowser: () => {},
      timeoutMs: 5000,
      onAuthorizeUrl: async (url) => {
        const state = new URL(url).searchParams.get('state') ?? '';
        await fetch(callbackUrl(url, { error: 'access_denied', state }));
      },
    });

    await expect(login).rejects.toThrow(/access_denied/);
    expect(readMobbinTokens(path)).toBeNull();
  });

  it('login answers 404 to a malformed callback target and still completes', async () => {
    const { fetchFn } = fakeFetch(oauthServerRoutes(TOKEN_RESPONSE));
    let malformedStatus = 0;
    const tokens = await loginMobbin({
      tokenPath: join(dir, 'mobbin.json'),
      fetchFn,
      now: () => NOW,
      openBrowser: () => {},
      timeoutMs: 5000,
      onAuthorizeUrl: async (url) => {
        const { port } = new URL(callbackUrl(url, {}));
        malformedStatus = await new Promise<number>((resolve, reject) => {
          httpRequest({ host: '127.0.0.1', port, path: '//' }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          })
            .on('error', reject)
            .end();
        });
        const state = new URL(url).searchParams.get('state') ?? '';
        await fetch(callbackUrl(url, { code: 'abc', state }));
      },
    });
    expect(malformedStatus).toBe(404);
    expect(tokens).toEqual(TOKENS);
  });

  it('login rejects when no callback arrives before timeoutMs', async () => {
    const path = join(dir, 'mobbin.json');
    const { fetchFn } = fakeFetch(oauthServerRoutes(TOKEN_RESPONSE));
    const login = loginMobbin({
      tokenPath: path,
      fetchFn,
      openBrowser: () => {},
      timeoutMs: 50,
      onAuthorizeUrl: () => {},
    });

    await expect(login).rejects.toThrow(/timed out/i);
    expect(readMobbinTokens(path)).toBeNull();
  });

  it('login gives up when Mobbin discovery never answers, before opening the browser', async () => {
    const path = join(dir, 'mobbin.json');
    const fetchFn = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const opened: string[] = [];
    const login = loginMobbin({
      tokenPath: path,
      fetchFn,
      openBrowser: (url) => opened.push(url),
      timeoutMs: 5000,
      requestTimeoutMs: 20,
    });

    await expect(login).rejects.toThrow('Mobbin did not answer in time (resource discovery)');
    expect(opened).toEqual([]);
    expect(readMobbinTokens(path)).toBeNull();
  });
});
