import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { DEFAULT_CLAUDE_MODEL } from './model';
import { askNexus } from './nexus';
import type { AskFn } from './redesign';
import { transcribeAudio, type AudioFormat, type TranscribeResult } from './transcribe';
import { screenshotUrl, type LinkScreenshotResult } from './linkScreenshot';
import type { PullRequestManager } from './prMode';
import type { DeviceStore } from './devices';
import { RateLimiter, clientAddress, constantTimeEqual, isTrustedLocalRequest } from './security';
import { buildTokenContext, discoverTokens, type TokenContext, type TokenModel } from './tokens';
import { fetchFigmaFrame, type FigmaFrameResult, type FigmaLink } from './figma';
import type { MobbinService } from './mobbin';
import { createLuceService, type LuceService } from './luce';
import { createOpenUiService, type OpenUiService } from './openUi';
import { createReusablesService, type ReusablesService } from './reusables';
import {
  createPrRecorder,
  dispatchRoutes,
  readJsonRequest,
  sendJson,
  type PoolStatus,
  type RouteHandler,
  type ServerContext,
} from './http';
import { JobStore } from './jobStore';
import * as adjustRoutes from './routes/adjust';
import * as appRoutes from './routes/app';
import * as insertRoutes from './routes/insert';
import * as miscRoutes from './routes/misc';
import * as redesignRoutes from './routes/redesign';
import * as screenRoutes from './routes/screen';
import * as sourceRoutes from './routes/sources';

export type { PoolStatus } from './http';

export type SwipeServerOptions = {
  root: string;
  ask?: AskFn;
  pollTimeoutMs?: number;
  poolStatus?: () => PoolStatus;
  token?: string;
  transcribe?: (audio: Buffer, format: AudioFormat) => Promise<TranscribeResult>;
  screenshot?: (url: string) => Promise<LinkScreenshotResult>;
  figmaToken?: string;
  figma?: (link: FigmaLink) => Promise<FigmaFrameResult>;
  tokens?: TokenModel;
  tokensPath?: string;
  pullRequest?: PullRequestManager;
  devices?: DeviceStore;
  remote?: boolean;
  jobs?: JobStore;
  mobbin?: MobbinService;
  openUi?: OpenUiService;
  reusables?: ReusablesService;
  luce?: LuceService;
};

const DEFAULT_POLL_TIMEOUT_MS = 15_000;
const MAX_PAIR_BODY_BYTES = 4096;

// Authenticated routes, tried in order until one answers. Paths do not overlap.
const ROUTES: readonly RouteHandler[] = [
  miscRoutes.handle,
  redesignRoutes.handle,
  insertRoutes.handle,
  screenRoutes.handle,
  appRoutes.handle,
  adjustRoutes.handle,
  sourceRoutes.handle,
];

function refuseLockedOut(res: ServerResponse, limiter: RateLimiter, address: string): boolean {
  const limit = limiter.check(address);
  if (limit.allowed) return false;
  res.setHeader('retry-after', String(Math.ceil(limit.retryAfterMs / 1000)));
  sendJson(res, 429, { error: 'too many failed attempts' });
  return true;
}

export function createSwipeServer(options: SwipeServerOptions): Server {
  const { root } = options;
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const poolStatus = options.poolStatus ?? (() => ({ warm: 0, total: 0 }));
  const ask: AskFn = options.ask ?? ((prompt) => askNexus(prompt, { cwd: root, model: DEFAULT_CLAUDE_MODEL }));
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  const transcribe =
    options.transcribe ??
    ((audio: Buffer, format: AudioFormat) => transcribeAudio({ audio, format, log }));
  const screenshot =
    options.screenshot ?? ((url: string) => screenshotUrl({ url, log }));
  const figma =
    options.figma ??
    ((link: FigmaLink) => fetchFigmaFrame({ link, token: options.figmaToken, log }));
  let tokenModelPromise: Promise<TokenModel> | null = null;
  const loadTokenModel = (): Promise<TokenModel> => {
    if (!tokenModelPromise) {
      if (options.tokens) {
        tokenModelPromise = Promise.resolve(options.tokens);
      } else {
        tokenModelPromise = discoverTokens({ root, tokensPath: options.tokensPath }).then((model) => {
          log(`[swipe] tokens: source=${model.source ?? 'none'} tokens=${model.tokens.length} skipped=${model.skipped}`);
          return model;
        });
      }
    }
    return tokenModelPromise;
  };
  const tokenContextFor = async (relativeFile: string): Promise<TokenContext | null> => {
    const model = await loadTokenModel();
    if (model.tokens.length === 0) return null;
    return buildTokenContext(model, relativeFile, root);
  };
  const jobs = options.jobs ?? new JobStore();
  const openUi = options.openUi ?? createOpenUiService();
  const reusables = options.reusables ?? createReusablesService();
  const luce = options.luce ?? createLuceService();
  const deviceByRequest = new WeakMap<IncomingMessage, string>();
  const deviceFor = (req: IncomingMessage): string | undefined => deviceByRequest.get(req);
  const ctx: ServerContext = {
    root,
    log,
    ask,
    pollTimeoutMs,
    poolStatus,
    transcribe,
    screenshot,
    figma,
    tokenContextFor,
    jobs,
    ...createPrRecorder(options.pullRequest),
    deviceFor,
    mobbin: options.mobbin,
    openUi,
    reusables,
    luce,
  };

  const authLimiter = new RateLimiter();
  const pairLimiter = new RateLimiter();
  const token = options.token;

  const openResponses = new Map<string, Set<ServerResponse>>();
  const trackResponse = (secret: string, res: ServerResponse): void => {
    const responses = openResponses.get(secret) ?? new Set();
    openResponses.set(secret, responses.add(res));
    res.once('close', () => {
      responses.delete(res);
      if (responses.size === 0 && openResponses.get(secret) === responses) openResponses.delete(secret);
    });
  };
  const stopRevocations = options.devices?.onSecretRevoked((secret) => {
    for (const res of openResponses.get(secret) ?? []) {
      if (!res.headersSent) sendJson(res, 401, { error: 'unauthorized' });
    }
  });

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const target = req.url ?? '/';
        if (!URL.canParse(target, 'http://127.0.0.1')) {
          sendJson(res, 400, { error: 'invalid request path' });
          return;
        }
        const url = new URL(target, 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname === '/healthz') {
          sendJson(res, 200, { ok: true });
          return;
        }
        const address = clientAddress(req.headers, req.socket.remoteAddress, {
          trustProxy: options.remote === true,
        });
        if (req.method === 'POST' && url.pathname === '/pair/exchange' && options.devices) {
          if (refuseLockedOut(res, pairLimiter, address)) return;
          const read = await readJsonRequest(req, res, MAX_PAIR_BODY_BYTES);
          if (!read.ok) return;
          // Again, because other guesses may have failed while this body was arriving.
          if (refuseLockedOut(res, pairLimiter, address)) return;
          const record = read.body as { code?: unknown } | null;
          const code = record && typeof record.code === 'string' ? record.code : '';
          const device = code ? options.devices.redeem(code) : null;
          if (!device) {
            pairLimiter.fail(address);
            sendJson(res, 401, { error: 'pairing code is invalid or expired' });
            return;
          }
          pairLimiter.reset(address);
          log(`[swipe] paired a device: ${device.id} (${device.label})`);
          sendJson(res, 200, { token: device.token, device: device.label, expiresAt: device.expiresAt });
          return;
        }
        if (token !== undefined || options.devices) {
          if (refuseLockedOut(res, authLimiter, address)) return;
          const header = req.headers['x-swipe-token'];
          const provided = Array.isArray(header) ? header[0] : header;
          let device: ReturnType<DeviceStore['authenticate']> = null;
          const globalMatch = token !== undefined && constantTimeEqual(token, provided);
          if (!globalMatch && options.devices) device = options.devices.authenticate(provided);
          if (!globalMatch && !device) {
            // A web page can send a request with no token from this Mac, never one with a guess.
            if (provided !== undefined) authLimiter.fail(address);
            sendJson(res, 401, { error: 'unauthorized' });
            return;
          }
          authLimiter.reset(address);
          if (device) {
            deviceByRequest.set(req, device.label);
            trackResponse(device.metroSecret, res);
          }
        } else if (!isTrustedLocalRequest(req.headers)) {
          sendJson(res, 403, { error: 'requests from web pages are not allowed' });
          return;
        }
        if (await dispatchRoutes(ROUTES, ctx, req, res, url)) return;
        sendJson(res, 404, { error: 'not found' });
      } catch (error) {
        if (!res.headersSent) sendJson(res, 500, { error: (error as Error).message });
        else res.end();
      }
    })();
  });
  server.once('close', () => stopRevocations?.());
  return server;
}
