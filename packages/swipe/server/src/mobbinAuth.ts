import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readBoundedText } from './boundedBody';
import { withDeadline } from './deadline';

export const MOBBIN_MCP_URL = 'https://api.mobbin.com/mcp';
export const MOBBIN_REQUEST_TIMEOUT_MS = 30_000;

const PROTECTED_RESOURCE_METADATA_URL = 'https://api.mobbin.com/.well-known/oauth-protected-resource/mcp';
const CLIENT_NAME = 'expo-swipe';
const SCOPE = 'openid';
const CALLBACK_PATH = '/callback';
const LOOPBACK_HOST = '127.0.0.1';
const MAX_RESPONSE_BYTES = 1024 * 1024;
const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_EXPIRES_IN_SECONDS = 3600;
const OAUTH_ERROR_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

export type MobbinTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  clientId: string;
  tokenEndpoint: string;
};

export type MobbinOAuthMetadata = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
};

export type MobbinLoginOptions = {
  tokenPath?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  openBrowser?: (url: string) => void;
  onAuthorizeUrl?: (url: string) => void | Promise<void>;
  timeoutMs?: number;
  requestTimeoutMs?: number;
};

// `rejected` is true when Mobbin refused the request itself (a 4xx answer or no
// refresh token), so logging in again is the fix. Otherwise the request failed
// on the way (network, timeout, 5xx, 429) and trying again later may work.
// Messages name the step and status only, never the request.
export class MobbinOAuthError extends Error {
  readonly rejected: boolean;

  constructor(message: string, rejected: boolean) {
    super(message);
    this.name = 'MobbinOAuthError';
    this.rejected = rejected;
  }
}

export function defaultMobbinTokenPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.SWIPE_MOBBIN_TOKEN_FILE?.trim();
  return override ? override : join(homedir(), '.swipe', 'mobbin.json');
}

function isMobbinTokens(value: unknown): value is MobbinTokens {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.accessToken === 'string' &&
    typeof record.refreshToken === 'string' &&
    typeof record.expiresAt === 'number' &&
    Number.isFinite(record.expiresAt) &&
    typeof record.clientId === 'string' &&
    typeof record.tokenEndpoint === 'string'
  );
}

export function readMobbinTokens(path: string): MobbinTokens | null {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isMobbinTokens(parsed)) return null;
    const { accessToken, refreshToken, expiresAt, clientId, tokenEndpoint } = parsed;
    return { accessToken, refreshToken, expiresAt, clientId, tokenEndpoint };
  } catch {
    return null;
  }
}

// Only folders this call creates get 0700: an existing parent (possibly the
// home folder, via SWIPE_MOBBIN_TOKEN_FILE) keeps its own mode.
export function writeMobbinTokens(path: string, tokens: MobbinTokens): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.swipe-tmp-${randomUUID()}`;
  try {
    writeFileSync(temp, `${JSON.stringify(tokens, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    chmodSync(temp, 0o600);
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {}
    throw error;
  }
}

export function clearMobbinTokens(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export function createPkcePair(verifier: string = randomBytes(32).toString('base64url')): {
  verifier: string;
  challenge: string;
} {
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = JSON.parse((await readBoundedText(response, MAX_RESPONSE_BYTES)) ?? 'null');
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function refusedStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// Describes a failed response from OAuth error fields only, never the request,
// so codes, verifiers and tokens cannot leak into logs.
async function responseError(action: string, response: Response): Promise<MobbinOAuthError> {
  const body = await readJson(response);
  const code = typeof body.error === 'string' && OAUTH_ERROR_CODE.test(body.error) ? `: ${body.error}` : '';
  return new MobbinOAuthError(`Mobbin ${action} failed (HTTP ${response.status})${code}`, refusedStatus(response.status));
}

// One deadline covers the request and reading its body, so a stalled
// connection cannot hold a login or a token refresh.
function fetchOAuthJson(
  action: string,
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  return withDeadline(
    timeoutMs,
    async (signal) => {
      let response: Response;
      try {
        response = await fetchFn(url, { ...init, signal: signal as unknown as RequestInit['signal'] });
      } catch {
        throw new MobbinOAuthError(`Could not reach Mobbin (${action})`, false);
      }
      if (!response.ok) throw await responseError(action, response);
      return readJson(response);
    },
    () => new MobbinOAuthError(`Mobbin did not answer in time (${action})`, false),
  );
}

function httpsUrl(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`Mobbin OAuth metadata is missing ${field}`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Mobbin OAuth metadata has an invalid ${field}`);
  }
  if (url.protocol !== 'https:') throw new Error(`Mobbin OAuth ${field} must use https`);
  return url.href;
}

// RFC 8414 section 3: the well-known segment goes between the host and any issuer path.
function authorizationServerMetadataUrl(issuer: string): string {
  const url = new URL(httpsUrl(issuer, 'authorization server'));
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  return `${url.origin}/.well-known/oauth-authorization-server${path}`;
}

export async function discoverMobbinOAuth(
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = MOBBIN_REQUEST_TIMEOUT_MS,
): Promise<MobbinOAuthMetadata> {
  const accept = { headers: { accept: 'application/json' } };
  const resource = await fetchOAuthJson('resource discovery', PROTECTED_RESOURCE_METADATA_URL, accept, fetchFn, timeoutMs);
  const servers = resource.authorization_servers;
  const issuer = Array.isArray(servers) ? servers.find((server) => typeof server === 'string') : undefined;
  if (typeof issuer !== 'string') throw new Error('Mobbin did not name an authorization server');

  const server = await fetchOAuthJson(
    'authorization server discovery',
    authorizationServerMetadataUrl(issuer),
    accept,
    fetchFn,
    timeoutMs,
  );
  return {
    authorizationEndpoint: httpsUrl(server.authorization_endpoint, 'authorization_endpoint'),
    tokenEndpoint: httpsUrl(server.token_endpoint, 'token_endpoint'),
    registrationEndpoint: httpsUrl(server.registration_endpoint, 'registration_endpoint'),
  };
}

export async function registerMobbinClient(
  metadata: MobbinOAuthMetadata,
  redirectUri: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = MOBBIN_REQUEST_TIMEOUT_MS,
): Promise<string> {
  const body = await fetchOAuthJson(
    'client registration',
    metadata.registrationEndpoint,
    {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    },
    fetchFn,
    timeoutMs,
  );
  if (typeof body.client_id !== 'string' || body.client_id === '') {
    throw new Error('Mobbin client registration returned no client_id');
  }
  return body.client_id;
}

async function requestTokens(
  action: string,
  tokenEndpoint: string,
  form: Record<string, string>,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const body = await fetchOAuthJson(
    action,
    tokenEndpoint,
    {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
    },
    fetchFn,
    timeoutMs,
  );
  if (typeof body.access_token !== 'string' || body.access_token === '') {
    throw new MobbinOAuthError(`Mobbin ${action} returned no access token`, false);
  }
  return body;
}

function expiresAt(body: Record<string, unknown>, now: () => number): number {
  const seconds =
    typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) && body.expires_in > 0
      ? body.expires_in
      : DEFAULT_EXPIRES_IN_SECONDS;
  return now() + seconds * 1000;
}

export async function exchangeMobbinCode(
  input: { code: string; verifier: string; clientId: string; redirectUri: string; tokenEndpoint: string },
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
  timeoutMs: number = MOBBIN_REQUEST_TIMEOUT_MS,
): Promise<MobbinTokens> {
  const body = await requestTokens(
    'token exchange',
    input.tokenEndpoint,
    {
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.verifier,
      resource: MOBBIN_MCP_URL,
    },
    fetchFn,
    timeoutMs,
  );
  return {
    accessToken: body.access_token as string,
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : '',
    expiresAt: expiresAt(body, now),
    clientId: input.clientId,
    tokenEndpoint: input.tokenEndpoint,
  };
}

export async function refreshMobbinTokens(
  tokens: MobbinTokens,
  fetchFn: typeof fetch = fetch,
  now: () => number = Date.now,
  timeoutMs: number = MOBBIN_REQUEST_TIMEOUT_MS,
): Promise<MobbinTokens> {
  if (tokens.refreshToken === '') {
    throw new MobbinOAuthError('Mobbin did not issue a refresh token. Log in to Mobbin again.', true);
  }
  const body = await requestTokens(
    'token refresh',
    tokens.tokenEndpoint,
    {
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: tokens.clientId,
      resource: MOBBIN_MCP_URL,
    },
    fetchFn,
    timeoutMs,
  );
  return {
    ...tokens,
    accessToken: body.access_token as string,
    refreshToken:
      typeof body.refresh_token === 'string' && body.refresh_token !== '' ? body.refresh_token : tokens.refreshToken,
    expiresAt: expiresAt(body, now),
  };
}

// Best effort only: the caller always shows the URL through onAuthorizeUrl.
function defaultOpenBrowser(url: string): void {
  if (process.platform !== 'darwin') return;
  try {
    const child = spawn('open', [url], { stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {}
}

function statesMatch(expected: string, received: string | null): boolean {
  if (received === null) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

const CALLBACK_PAGE_DONE = '<!doctype html><title>Swipe</title><p>Mobbin login received. You can close this tab and return to your terminal.</p>';
const CALLBACK_PAGE_FAILED = '<!doctype html><title>Swipe</title><p>Mobbin login failed. Return to your terminal for details.</p>';

type CallbackListener = {
  redirectUri: string;
  arm: (state: string, timeoutMs: number) => Promise<string>;
  close: () => Promise<void>;
};

async function listenForCallback(): Promise<CallbackListener> {
  let settle: ((result: { code: string } | { error: Error }) => void) | null = null;
  let expectedState = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const server = createServer((req, res) => {
    const target = req.url ?? '/';
    const origin = `http://${LOOPBACK_HOST}`;
    const url = URL.canParse(target, origin) ? new URL(target, origin) : null;
    if (!url || req.method !== 'GET' || url.pathname !== CALLBACK_PATH || settle === null) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    const finish = settle;
    const fail = (status: number, message: string) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(CALLBACK_PAGE_FAILED);
      finish({ error: new Error(message) });
    };
    if (!statesMatch(expectedState, url.searchParams.get('state'))) {
      fail(400, 'Mobbin login failed: the callback state did not match. Try logging in again.');
      return;
    }
    const oauthError = url.searchParams.get('error');
    if (oauthError !== null) {
      const code = OAUTH_ERROR_CODE.test(oauthError) ? oauthError : 'unknown_error';
      fail(400, `Mobbin login failed: ${code}`);
      return;
    }
    const code = url.searchParams.get('code');
    if (!code) {
      fail(400, 'Mobbin login failed: the callback had no authorization code');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(CALLBACK_PAGE_DONE);
    finish({ code });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK_HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;

  return {
    redirectUri: `http://${LOOPBACK_HOST}:${port}${CALLBACK_PATH}`,
    arm: (state, timeoutMs) =>
      new Promise<string>((resolve, reject) => {
        expectedState = state;
        timer = setTimeout(() => {
          settle = null;
          reject(new Error('Timed out waiting for the Mobbin login to finish in the browser'));
        }, timeoutMs);
        settle = (result) => {
          settle = null;
          clearTimeout(timer);
          if ('code' in result) resolve(result.code);
          else reject(result.error);
        };
      }),
    close: () =>
      new Promise<void>((resolve) => {
        clearTimeout(timer);
        settle = null;
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export async function loginMobbin(options: MobbinLoginOptions = {}): Promise<MobbinTokens> {
  const tokenPath = options.tokenPath ?? defaultMobbinTokenPath();
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const openBrowser = options.openBrowser ?? defaultOpenBrowser;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? MOBBIN_REQUEST_TIMEOUT_MS;

  const listener = await listenForCallback();
  try {
    const metadata = await discoverMobbinOAuth(fetchFn, requestTimeoutMs);
    const clientId = await registerMobbinClient(metadata, listener.redirectUri, fetchFn, requestTimeoutMs);
    const pkce = createPkcePair();
    const state = randomBytes(32).toString('base64url');

    const authorizeUrl = new URL(metadata.authorizationEndpoint);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', clientId);
    authorizeUrl.searchParams.set('redirect_uri', listener.redirectUri);
    authorizeUrl.searchParams.set('scope', SCOPE);
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('code_challenge', pkce.challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('resource', MOBBIN_MCP_URL);

    const callback = listener.arm(state, timeoutMs);
    // The callback can settle while onAuthorizeUrl is still running; this keeps
    // an early rejection from being reported as unhandled before it is awaited.
    callback.catch(() => {});
    openBrowser(authorizeUrl.href);
    await options.onAuthorizeUrl?.(authorizeUrl.href);
    const code = await callback;

    const tokens = await exchangeMobbinCode(
      { code, verifier: pkce.verifier, clientId, redirectUri: listener.redirectUri, tokenEndpoint: metadata.tokenEndpoint },
      fetchFn,
      now,
      requestTimeoutMs,
    );
    writeMobbinTokens(tokenPath, tokens);
    return tokens;
  } finally {
    await listener.close();
  }
}
