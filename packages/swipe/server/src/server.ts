import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { askNexus } from './nexus';
import { startRedesignJob, type AskFn, type RedesignJob, type RedesignRequest } from './redesign';

export type PoolStatus = {
  warm: number;
  total: number;
};

export type SwipeServerOptions = {
  root: string;
  ask?: AskFn;
  pollTimeoutMs?: number;
  poolStatus?: () => PoolStatus;
  token?: string;
};

const DEFAULT_POLL_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 1024 * 1024;
const execFileAsync = promisify(execFile);

type JobEntry = {
  job: RedesignJob;
  request: RedesignRequest;
  target: string;
  source: string;
};

async function gitDiff(root: string, relativeFile: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', root, 'diff', '--no-color', '--', relativeFile],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout;
  } catch {
    return '';
  }
}

function parseKeepRequest(body: unknown): { jobId: string; versionIndex: number } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.jobId !== 'string' || !record.jobId) return 'jobId must be a string';
  if (typeof record.versionIndex !== 'number' || !Number.isInteger(record.versionIndex)) {
    return 'versionIndex must be an integer';
  }
  if (record.versionIndex < 0) return 'versionIndex must not be negative';
  return { jobId: record.jobId, versionIndex: record.versionIndex };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error('request body too large');
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function parseRequest(body: unknown): RedesignRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const strings = ['componentId', 'relativeFile', 'name', 'signature', 'complaint'] as const;
  for (const key of strings) {
    if (typeof record[key] !== 'string') return `${key} must be a string`;
  }
  if (!record.complaint || !(record.complaint as string).trim()) return 'complaint is required';
  if (!Array.isArray(record.allowedImports)) return 'allowedImports must be an array';
  if (!record.allowedImports.every((item) => typeof item === 'string')) {
    return 'allowedImports must contain strings';
  }
  if (record.baseSource !== undefined && typeof record.baseSource !== 'string') {
    return 'baseSource must be a string';
  }
  return {
    componentId: record.componentId as string,
    relativeFile: record.relativeFile as string,
    name: record.name as string,
    signature: record.signature as string,
    allowedImports: record.allowedImports as string[],
    complaint: (record.complaint as string).trim(),
    ...(typeof record.baseSource === 'string' ? { baseSource: record.baseSource } : {}),
  };
}

function resolveInsideRoot(root: string, relativeFile: string): string | null {
  if (isAbsolute(relativeFile)) return null;
  const target = resolve(root, relativeFile);
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('node_modules')) {
    return null;
  }
  return target;
}

export function createSwipeServer(options: SwipeServerOptions): Server {
  const { root } = options;
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const poolStatus = options.poolStatus ?? (() => ({ warm: 0, total: 0 }));
  const ask: AskFn = options.ask ?? ((prompt) => askNexus(prompt, { cwd: root }));
  const jobs = new Map<string, JobEntry>();

  const handleRedesign = async (req: IncomingMessage, res: ServerResponse) => {
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, { error: `invalid JSON: ${(error as Error).message}` });
      return;
    }
    const request = parseRequest(body);
    if (typeof request === 'string') {
      sendJson(res, 400, { error: request });
      return;
    }
    const target = resolveInsideRoot(root, request.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
      return;
    }
    const jobId = randomUUID();
    jobs.set(jobId, { job: startRedesignJob({ source, request, ask }), request, target, source });
    sendJson(res, 200, { jobId });
  };

  const handleKeep = async (req: IncomingMessage, res: ServerResponse) => {
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, { error: `invalid JSON: ${(error as Error).message}` });
      return;
    }
    const parsed = parseKeepRequest(body);
    if (typeof parsed === 'string') {
      sendJson(res, 400, { error: parsed });
      return;
    }
    const entry = jobs.get(parsed.jobId);
    if (!entry) {
      sendJson(res, 404, { error: 'unknown job' });
      return;
    }
    const version = entry.job.snapshot().versions[parsed.versionIndex];
    if (!version) {
      sendJson(res, 400, { error: `unknown version index: ${parsed.versionIndex}` });
      return;
    }
    const current = await readFile(entry.target, 'utf8');
    if (current !== entry.source) {
      sendJson(res, 409, {
        error: `${entry.request.relativeFile} changed since the versions were made`,
      });
      return;
    }
    const content = version.source.endsWith('\n') ? version.source : `${version.source}\n`;
    await writeFile(entry.target, content, 'utf8');
    const diff = await gitDiff(root, entry.request.relativeFile);
    if (diff) console.log(diff);
    sendJson(res, 200, { file: entry.request.relativeFile, diff });
  };

  const handleJob = async (jobId: string, since: number, res: ServerResponse) => {
    const entry = jobs.get(jobId);
    if (!entry) {
      sendJson(res, 404, { error: 'unknown job' });
      return;
    }
    const snapshot = await entry.job.waitForVersions(since, pollTimeoutMs);
    sendJson(res, 200, { ...snapshot, versions: snapshot.versions.slice(since) });
  };

  return createServer((req, res) => {
    void (async () => {
      try {
        if (options.token && req.headers['x-swipe-token'] !== options.token) {
          sendJson(res, 401, { error: 'unauthorized: missing or invalid token' });
          return;
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname === '/health') {
          const { warm, total } = poolStatus();
          sendJson(res, 200, { ok: true, ready: total === 0 || warm >= total, warm, total });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/redesign') {
          await handleRedesign(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/keep') {
          await handleKeep(req, res);
          return;
        }
        const jobMatch = /^\/jobs\/([^/]+)$/.exec(url.pathname);
        if (req.method === 'GET' && jobMatch) {
          const since = Math.max(0, Number.parseInt(url.searchParams.get('since') ?? '0', 10) || 0);
          await handleJob(decodeURIComponent(jobMatch[1]), since, res);
          return;
        }
        sendJson(res, 404, { error: 'not found' });
      } catch (error) {
        if (!res.headersSent) sendJson(res, 500, { error: (error as Error).message });
        else res.end();
      }
    })();
  });
}
