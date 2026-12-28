import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { executableFile, findOnPath } from './cliArgs';
import { buildOneLink, buildPairingLink } from './pairing';
import type { DeviceLink, PublicDevice } from './devices';
import { renderQrTerminal, encodeQr } from './qr';

export type TunnelProcess = {
  stop: () => Promise<void>;
  exited: Promise<number | null>;
};

export type TunnelRunner = {
  available: () => Promise<boolean>;
  start: (args: string[], options: { onLine: (line: string) => void }) => TunnelProcess;
};

const TUNNEL_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

export function parseTunnelUrl(line: string): string | null {
  const match = TUNNEL_URL.exec(line);
  return match ? match[0].toLowerCase() : null;
}

export function cloudflaredArgs(port: number): string[] {
  return ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];
}

export function createCloudflaredRunner(): TunnelRunner {
  return {
    async available() {
      return findOnPath('cloudflared', process.env.PATH, executableFile) !== null;
    },
    start(args, options) {
      const child = spawn('cloudflared', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const handleLine = (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split(/\r?\n/)) {
          if (line.trim()) options.onLine(line);
        }
      };
      child.stdout?.on('data', handleLine);
      child.stderr?.on('data', handleLine);
      const exited = new Promise<number | null>((resolve) => {
        child.on('error', () => resolve(127));
        child.on('close', (code) => resolve(code));
      });
      let stopped: Promise<void> | null = null;
      return {
        exited,
        stop() {
          if (!stopped) {
            stopped = new Promise<void>((resolve) => {
              if (child.exitCode !== null || child.signalCode !== null) {
                resolve();
                return;
              }
              const timer = setTimeout(() => {
                child.kill('SIGKILL');
                resolve();
              }, 2_000);
              child.once('close', () => {
                clearTimeout(timer);
                resolve();
              });
              child.kill('SIGTERM');
            });
          }
          return stopped;
        },
      };
    },
  };
}

export type RemoteTunnelResult =
  | { ok: true; url: string; stop: () => Promise<void> }
  | { ok: false; reason: 'missing-tool' | 'failed' | 'timeout'; detail?: string };

// Quick tunnels fail now and then, and Cloudflare limits how fast they are created.
const TUNNEL_RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

type RemoteTunnelOptions = {
  port: number;
  runner: TunnelRunner;
  timeoutMs?: number;
};

export async function startRemoteTunnel(
  options: RemoteTunnelOptions & { retryDelaysMs?: readonly number[]; log?: (line: string) => void },
): Promise<RemoteTunnelResult> {
  if (!(await options.runner.available())) return { ok: false, reason: 'missing-tool' };
  let attempt = await startTunnelOnce(options);
  for (const delayMs of options.retryDelaysMs ?? TUNNEL_RETRY_DELAYS_MS) {
    if (attempt.result.ok || !attempt.retryable) break;
    const seconds = Math.max(1, Math.round(delayMs / 1000));
    options.log?.(
      `[swipe] the tunnel did not start (${attempt.result.detail ?? attempt.result.reason}). Trying again in ${seconds} s.`,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    attempt = await startTunnelOnce(options);
  }
  return attempt.result;
}

async function startTunnelOnce(
  options: RemoteTunnelOptions,
): Promise<{ result: RemoteTunnelResult; retryable: boolean }> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const buffered: string[] = [];
  let listener: ((line: string) => void) | null = null;
  let process: TunnelProcess;
  try {
    process = options.runner.start(cloudflaredArgs(options.port), {
      onLine: (line) => {
        if (listener) listener(line);
        else buffered.push(line);
      },
    });
  } catch (error) {
    return { result: { ok: false, reason: 'failed', detail: (error as Error).message }, retryable: false };
  }
  const result = await new Promise<RemoteTunnelResult>((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (value: RemoteTunnelResult) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      listener = null;
      resolve(value);
    };
    let stopped: Promise<void> | null = null;
    const stopOnce = () => {
      if (!stopped) stopped = process.stop();
      return stopped;
    };
    const handleLine = (line: string) => {
      const url = parseTunnelUrl(line);
      if (url) finish({ ok: true, url, stop: stopOnce });
    };
    listener = handleLine;
    for (const line of buffered) handleLine(line);
    buffered.length = 0;
    timer = setTimeout(() => {
      finish({ ok: false, reason: 'timeout' });
    }, timeoutMs);
    void process.exited.then((code) => {
      if (!done) finish({ ok: false, reason: 'failed', detail: `cloudflared exited with code ${code}` });
    });
  });
  if (!result.ok) {
    await process.stop().catch(() => {});
  }
  return { result, retryable: true };
}

export async function runShutdown(input: {
  tunnel?: TunnelProcess | null;
  tunnels?: TunnelProcess[];
  closeProxy?: () => Promise<void> | void;
  closePool: () => void;
  closeServer: (done: () => void) => void;
  exit: (code: number) => void;
}): Promise<void> {
  const tunnels = [...(input.tunnels ?? []), ...(input.tunnel ? [input.tunnel] : [])];
  for (const tunnel of tunnels) {
    try {
      await tunnel.stop();
    } catch {
      // keep shutting down
    }
  }
  try {
    await input.closeProxy?.();
  } catch {
    // keep shutting down
  }
  input.closePool();
  await new Promise<void>((resolve) => {
    input.closeServer(() => resolve());
  });
  input.exit(0);
}

export type MetroProbeStatus = 'metro' | 'other' | 'closed';

export async function probeMetroStatus(
  port: number,
  host = '127.0.0.1',
  timeoutMs = 500,
): Promise<MetroProbeStatus> {
  return new Promise<MetroProbeStatus>((resolve) => {
    let settled = false;
    let connected = false;
    const finish = (value: MetroProbeStatus) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = httpRequest(
      { host, port, path: '/status', method: 'GET', headers: { accept: 'text/plain' } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (body.length < 256) body += chunk;
        });
        res.on('end', () => {
          finish(
            res.statusCode === 200 && body.trim() === 'packager-status:running' ? 'metro' : 'other',
          );
        });
        res.on('error', () => finish('other'));
      },
    );
    req.on('socket', (socket) => {
      socket.once('connect', () => {
        connected = true;
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish(connected ? 'other' : 'closed');
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      finish(error.code === 'ECONNREFUSED' ? 'closed' : connected ? 'other' : 'closed');
    });
    req.end();
  });
}

export async function probeMetro(
  port: number,
  host = '127.0.0.1',
  timeoutMs = 500,
): Promise<boolean> {
  return (await probeMetroStatus(port, host, timeoutMs)) === 'metro';
}

export function formatOneLinkStartup(input: {
  serverUrl: string;
  metroUrl: string;
  scheme: string;
  code: string;
  ttlMs?: number;
}): string {
  const link = buildOneLink({ scheme: input.scheme, manifestUrl: input.metroUrl });
  const minutes = Math.max(1, Math.round((input.ttlMs ?? 10 * 60_000) / 60_000));
  const qr = renderQrTerminal(encodeQr(link).modules);
  return [
    "[swipe] remote mode: this server can change your app's source and run code workers. Anyone with the link can reach it until you stop the server.",
    `[swipe] remote address: ${input.serverUrl}`,
    `[swipe] metro address: ${input.metroUrl}`,
    `[swipe] hand-off link: ${link}`,
    `[swipe] pairing code: single use, expires in ${minutes} minutes. Scan to open the app and pair:`,
    qr,
  ].join('\n');
}

export type RemoteKeyContext = {
  createLink: () => DeviceLink;
  revoke: (id: number) => PublicDevice | null;
  revokeAll: () => number;
  printLink: (link: DeviceLink) => void;
  log: (line: string) => void;
};

export function handleRemoteKey(key: string, context: RemoteKeyContext): boolean {
  if (key === 'p') {
    context.printLink(context.createLink());
    return true;
  }
  if (key === 'r') {
    const count = context.revokeAll();
    context.log(`[swipe] revoked all devices (${count})`);
    return true;
  }
  if (/^[1-9]$/.test(key)) {
    const id = Number.parseInt(key, 10);
    const device = context.revoke(id);
    context.log(
      device
        ? `[swipe] revoked device ${device.id} (${device.label})`
        : `[swipe] no device ${id}`,
    );
    return true;
  }
  return false;
}

export function formatRemoteStartup(input: {
  url: string;
  scheme: string;
  code: string;
  ttlMs?: number;
}): string {
  const link = buildPairingLink({ scheme: input.scheme, serverUrl: input.url, code: input.code });
  const minutes = Math.max(1, Math.round((input.ttlMs ?? 10 * 60_000) / 60_000));
  const qr = renderQrTerminal(encodeQr(link).modules);
  return [
    "[swipe] remote mode: this server can change your app's source and run code workers. Anyone with the pairing link can reach it until you stop the server.",
    `[swipe] remote address: ${input.url}`,
    `[swipe] pairing link: ${link}`,
    `[swipe] pairing code: single use, expires in ${minutes} minutes. Scan to pair:`,
    qr,
  ].join('\n');
}
