import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AskFn, RedesignJob, RedesignRequest } from './redesign';
import type { InsertJob, InsertJobRequest } from './insertJob';
import type { ScreenJob, ScreenJobRequest, ScreenTarget } from './screenJob';
import type { AppJob } from './appJobs';
import type { AudioFormat, TranscribeResult } from './transcribe';
import type { LinkScreenshotResult } from './linkScreenshot';
import type { FigmaFrameResult, FigmaLink } from './figma';
import type { PullRequestManager, PullRequestOutcome } from './prMode';
import type { TokenContext } from './tokens';
import type { MobbinService } from './mobbin';
import type { OpenUiService } from './openUi';
import type { ReusablesService } from './reusables';
import type { LuceService } from './luce';

export type PoolStatus = {
  warm: number;
  total: number;
};

export type ComponentJobEntry = {
  kind: 'component';
  job: RedesignJob;
  request: RedesignRequest;
  target: string;
  source: string;
};

export type AppJobEntry = {
  kind: 'app';
  job: AppJob;
  mainFile: string;
  target: string;
  source: string;
  name: string;
  request: string;
};

export type InsertJobEntry = {
  kind: 'insert';
  job: InsertJob;
  request: InsertJobRequest;
  parentTarget: string;
  parentSource: string;
  componentTarget: string;
};

export type ScreenJobEntry = {
  kind: 'screen';
  job: ScreenJob;
  request: ScreenJobRequest;
  screenTarget: ScreenTarget;
  target: string;
  // The file Keep links or registers the new screen in: the Expo Router home
  // route, or the React Navigation layout.
  homeFile: string;
  homeTarget: string | null;
};

export type JobEntry = ComponentJobEntry | AppJobEntry | InsertJobEntry | ScreenJobEntry;

export type PrCheck = { ok: true } | { ok: false; error: string };

export type PrRecordInput = Parameters<PullRequestManager['recordKeep']>[0];

export type ServerContext = {
  root: string;
  log: (line: string) => void;
  ask: AskFn;
  pollTimeoutMs: number;
  poolStatus: () => PoolStatus;
  transcribe: (audio: Buffer, format: AudioFormat) => Promise<TranscribeResult>;
  screenshot: (url: string) => Promise<LinkScreenshotResult>;
  figma: (link: FigmaLink) => Promise<FigmaFrameResult>;
  tokenContextFor: (relativeFile: string) => Promise<TokenContext | null>;
  jobs: Map<string, JobEntry>;
  checkPrClean: (relativeFiles: string[]) => Promise<PrCheck | null>;
  recordPr: (check: PrCheck | null, input: PrRecordInput) => Promise<PullRequestOutcome | undefined>;
  deviceFor: (req: IncomingMessage) => string | undefined;
  mobbin: MobbinService | undefined;
  openUi: OpenUiService;
  reusables: ReusablesService;
  luce: LuceService;
};

// Returns true when it answered the request; false passes it to the next handler.
export type RouteHandler = (
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) => Promise<boolean>;

export type RequestHandler = (ctx: ServerContext, req: IncomingMessage, res: ServerResponse) => Promise<void>;

// Matches POST requests by exact pathname.
export function postRoutes(routes: Record<string, RequestHandler>): RouteHandler {
  const table = new Map(Object.entries(routes));
  return async (ctx, req, res, url) => {
    const route = req.method === 'POST' ? table.get(url.pathname) : undefined;
    if (!route) return false;
    await route(ctx, req, res);
    return true;
  };
}

export async function dispatchRoutes(
  handlers: readonly RouteHandler[],
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  for (const handle of handlers) {
    if (await handle(ctx, req, res, url)) return true;
  }
  return false;
}

export const MAX_BODY_BYTES = 8 * 1024 * 1024;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

export class BodyTooLargeError extends Error {}

export async function readRawBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new BodyTooLargeError('request body too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new BodyTooLargeError('request body too large');
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

type JsonReadResult = { ok: true; body: unknown } | { ok: false };

export async function readJsonRequest(
  req: IncomingMessage,
  res: ServerResponse,
  limit = MAX_BODY_BYTES,
): Promise<JsonReadResult> {
  try {
    return { ok: true, body: await readJsonBody(req, limit) };
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      sendJson(res, 413, { error: 'request body too large' });
    } else {
      sendJson(res, 400, { error: `invalid JSON: ${(error as Error).message}` });
    }
    return { ok: false };
  }
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

export function withTrailingNewline(source: string): string {
  return source.endsWith('\n') ? source : `${source}\n`;
}

const execFileAsync = promisify(execFile);

// Literal, because Expo Router names such as app/[id].tsx are globs to git.
function gitFiles(root: string, args: string[], files: string[]): Promise<{ stdout: string }> {
  return execFileAsync('git', ['--literal-pathspecs', '-C', root, ...args, '--', ...files], {
    maxBuffer: 4 * 1024 * 1024,
  });
}

export async function gitDiff(root: string, relativeFiles: string | string[]): Promise<string> {
  const files = Array.isArray(relativeFiles) ? relativeFiles : [relativeFiles];
  const untracked: string[] = [];
  for (const file of files) {
    try {
      await gitFiles(root, ['ls-files', '--error-unmatch'], [file]);
    } catch {
      untracked.push(file);
    }
  }
  if (untracked.length > 0) {
    try {
      await gitFiles(root, ['add', '-N'], untracked);
    } catch {
      // fall through: the diff will omit new files
    }
  }
  try {
    const { stdout } = await gitFiles(root, ['diff', '--no-color'], files);
    return stdout;
  } catch {
    return '';
  } finally {
    if (untracked.length > 0) {
      await gitFiles(root, ['reset', '-q'], untracked).catch(() => {});
    }
  }
}

export function createPrRecorder(
  pullRequest: PullRequestManager | undefined,
): Pick<ServerContext, 'checkPrClean' | 'recordPr'> {
  const checkPrClean = async (relativeFiles: string[]): Promise<PrCheck | null> => {
    if (!pullRequest) return null;
    try {
      const check = await pullRequest.checkClean(relativeFiles);
      if (check.clean) return { ok: true };
      return {
        ok: false,
        error: `Skipped the pull request commit because ${check.file} already had uncommitted changes.`,
      };
    } catch (error) {
      const detail = String((error as Error).message ?? error).replace(/\s+/g, ' ').trim().slice(0, 120);
      return {
        ok: false,
        error: `Could not check for uncommitted changes before the pull request commit${detail ? `: ${detail}` : ''}.`,
      };
    }
  };
  const recordPr = async (
    check: PrCheck | null,
    input: PrRecordInput,
  ): Promise<PullRequestOutcome | undefined> => {
    if (!pullRequest || !check) return undefined;
    if (!check.ok) return { ok: false, error: check.error };
    try {
      return await pullRequest.recordKeep(input);
    } catch (error) {
      const detail = String((error as Error).message ?? error).replace(/\s+/g, ' ').trim().slice(0, 120);
      return {
        ok: false,
        error: `Could not update the pull request: ${detail || 'unexpected error'}.`,
      };
    }
  };
  return { checkPrClean, recordPr };
}
