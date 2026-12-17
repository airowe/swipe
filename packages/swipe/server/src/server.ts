import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { askNexus } from './nexus';
import { startRedesignJob, type AskFn, type RedesignJob, type RedesignRequest } from './redesign';

export type SwipeServerOptions = {
  root: string;
  ask?: AskFn;
  pollTimeoutMs?: number;
};

const DEFAULT_POLL_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 1024 * 1024;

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
  return {
    componentId: record.componentId as string,
    relativeFile: record.relativeFile as string,
    name: record.name as string,
    signature: record.signature as string,
    allowedImports: record.allowedImports as string[],
    complaint: (record.complaint as string).trim(),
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
  const ask: AskFn = options.ask ?? ((prompt) => askNexus(prompt, { cwd: root }));
  const jobs = new Map<string, RedesignJob>();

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
    jobs.set(jobId, startRedesignJob({ source, request, ask }));
    sendJson(res, 200, { jobId });
  };

  const handleJob = async (jobId: string, since: number, res: ServerResponse) => {
    const job = jobs.get(jobId);
    if (!job) {
      sendJson(res, 404, { error: 'unknown job' });
      return;
    }
    const snapshot = await job.waitForVersions(since, pollTimeoutMs);
    sendJson(res, 200, { ...snapshot, versions: snapshot.versions.slice(since) });
  };

  return createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname === '/health') {
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/redesign') {
          await handleRedesign(req, res);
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
