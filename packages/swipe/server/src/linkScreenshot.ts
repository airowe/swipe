import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executableFile, findOnPath } from './cliArgs';
import { outputTail } from './outputTail';
import { startGuardedProxy, type Dial, type GuardedProxy, type TargetDecision } from './linkProxy';

export type LinkScreenshotResult = {
  url: string;
  base64: string;
  mimeType: 'image/png';
  width: number;
  height: number;
  durationMs: number;
};

export type LinkScreenshotErrorCode =
  | 'invalid-url'
  | 'blocked-address'
  | 'missing-chrome'
  | 'timeout'
  | 'failed';

export class LinkScreenshotError extends Error {
  readonly code: LinkScreenshotErrorCode;

  constructor(code: LinkScreenshotErrorCode, message: string) {
    super(message);
    this.name = 'LinkScreenshotError';
    this.code = code;
  }
}

export type CommandRunnerInput = { cmd: string; args: string[]; timeoutMs: number };
export type CommandRunner = (input: CommandRunnerInput) => Promise<string>;

export type ScreenshotInput = {
  url: string;
  chromePath?: string;
  timeoutMs?: number;
  run?: CommandRunner;
  resolve?: (hostname: string) => Promise<string[]>;
  dial?: Dial;
  now?: () => number;
  log?: (line: string) => void;
};

export const DEFAULT_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_CHROME_NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];

export function findChrome(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  isExecutable: (file: string) => boolean = executableFile,
): string {
  if (env.SWIPE_CHROME_PATH) return env.SWIPE_CHROME_PATH;
  if (platform === 'darwin') return DEFAULT_CHROME_PATH;
  for (const name of LINUX_CHROME_NAMES) {
    const found = findOnPath(name, env.PATH, isExecutable);
    if (found) return found;
  }
  return LINUX_CHROME_NAMES[0];
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
const WINDOW_SIZE = '1280,900';

function ipv4Octets(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

function privateIpv4([a, b]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function ipv6Groups(address: string): number[] | null {
  let canonical: string;
  try {
    canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const [head, tail] = canonical.split('::').map((part) => (part === '' ? [] : part.split(':')));
  const groups = tail ? [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return groups.map((group) => Number.parseInt(group, 16));
}

// The IPv4 address inside an IPv4-compatible, IPv4-mapped, NAT64 or 6to4 address.
function embeddedIpv4(groups: number[]): number[] | null {
  const prefix = groups.slice(0, 6).map((group) => group.toString(16)).join(':');
  const inLastGroups = ['0:0:0:0:0:0', '0:0:0:0:0:ffff', '64:ff9b:0:0:0:0'].includes(prefix);
  if (!inLastGroups && groups[0] !== 0x2002) return null;
  const [high, low] = inLastGroups ? groups.slice(6) : groups.slice(1, 3);
  return [high >> 8, high & 0xff, low >> 8, low & 0xff];
}

function privateIpv6(address: string): boolean {
  const groups = ipv6Groups(address.split('%')[0]);
  if (!groups) return true;
  const embedded = embeddedIpv4(groups);
  if (embedded) return privateIpv4(embedded);
  const [first] = groups;
  return (first & 0xfe00) === 0xfc00 || (first & 0xff80) === 0xfe80 || (first & 0xff00) === 0xff00;
}

export function isPrivateAddress(address: string): boolean {
  const bare = address.trim().replace(/^\[|\]$/g, '');
  const octets = ipv4Octets(bare);
  if (octets) return privateIpv4(octets);
  if (bare.includes(':')) return privateIpv6(bare);
  return false;
}

function isIpLiteral(host: string): boolean {
  return ipv4Octets(host) !== null || host.includes(':');
}

function isLocalHostname(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local');
}

export async function checkLinkHost(
  rawHost: string,
  resolve: (hostname: string) => Promise<string[]>,
): Promise<TargetDecision> {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isLocalHostname(host)) return { kind: 'block' };
  if (isIpLiteral(host)) return isPrivateAddress(host) ? { kind: 'block' } : { kind: 'allow', address: host };
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch (error) {
    return { kind: 'fail', message: `Could not resolve ${host}: ${(error as Error).message}` };
  }
  if (addresses.length === 0) return { kind: 'fail', message: `Could not resolve ${host}.` };
  if (addresses.some((address) => isPrivateAddress(address))) return { kind: 'block' };
  return { kind: 'allow', address: addresses[0] };
}

export function validateLinkUrl(raw: string): URL | string {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return 'Only http:// and https:// links are supported.';
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return 'Enter a valid URL starting with http:// or https://';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'Only http:// and https:// links are supported.';
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return 'Enter a valid URL starting with http:// or https://';
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (isLocalHostname(bare)) {
    return 'Local and private addresses are not allowed.';
  }
  if (isIpLiteral(bare) && isPrivateAddress(bare)) {
    return 'Local and private addresses are not allowed.';
  }
  return url;
}

const defaultRunner: CommandRunner = ({ cmd, args, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve('');
      else reject(new Error(stderr || `Chrome exited with code ${code}`));
    });
  });

async function defaultResolve(hostname: string): Promise<string[]> {
  const entries = await lookup(hostname, { all: true, verbatim: true });
  return entries.map((entry) => entry.address);
}

export function pngDimensions(png: Buffer): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 24 || !signature.every((byte, index) => png[index] === byte)) return null;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

export async function screenshotUrl(input: ScreenshotInput): Promise<LinkScreenshotResult> {
  const validated = validateLinkUrl(input.url);
  if (typeof validated === 'string') throw new LinkScreenshotError('invalid-url', validated);
  const url = validated;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  const resolve = input.resolve ?? defaultResolve;
  const decision = await checkLinkHost(host, resolve);
  if (decision.kind === 'fail') throw new LinkScreenshotError('failed', decision.message);
  if (decision.kind === 'block') {
    throw new LinkScreenshotError(
      'blocked-address',
      'That link resolves to a private or local address, which is not allowed.',
    );
  }

  const chrome = input.chromePath ?? findChrome();
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const run = input.run ?? defaultRunner;
  const now = input.now ?? Date.now;
  const dir = await mkdtemp(join(tmpdir(), 'swipe-link-'));
  const shotPath = join(dir, 'page.png');
  const started = now();
  let proxy: GuardedProxy | undefined;
  try {
    proxy = await startGuardedProxy({
      resolveTarget: (target) => checkLinkHost(target, resolve),
      ...(input.dial ? { dial: input.dial } : {}),
    });
    try {
      await run({
        cmd: chrome,
        args: [
          '--headless=new',
          '--disable-gpu',
          '--hide-scrollbars',
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-extensions',
          '--disable-background-networking',
          `--proxy-server=http://127.0.0.1:${proxy.port}`,
          '--proxy-bypass-list=<-loopback>',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
          `--user-data-dir=${join(dir, 'profile')}`,
          `--window-size=${WINDOW_SIZE}`,
          '--virtual-time-budget=3000',
          `--screenshot=${shotPath}`,
          url.toString(),
        ],
        timeoutMs,
      });
    } catch (error) {
      const caught = error as NodeJS.ErrnoException;
      if (caught.code === 'ENOENT') {
        throw new LinkScreenshotError(
          'missing-chrome',
          'Google Chrome or Chromium was not found on the computer running Swipe. Install it, or set SWIPE_CHROME_PATH to its path.',
        );
      }
      if (caught.code === 'ETIMEDOUT') {
        throw new LinkScreenshotError(
          'timeout',
          `Screenshot timed out after ${Math.round(timeoutMs / 1000)}s.`,
        );
      }
      throw new LinkScreenshotError('failed', `Chrome failed: ${outputTail(caught.message)}`);
    }
    const blocked = proxy.blocked();
    if (blocked.length > 0) {
      input.log?.(`[swipe] screenshot: url=${host} blocked=${[...new Set(blocked)].join(',')}`);
      throw new LinkScreenshotError(
        'blocked-address',
        'That page tried to load a private or local address (for example through a redirect), which is not allowed.',
      );
    }
    let png: Buffer;
    try {
      png = await readFile(shotPath);
    } catch {
      throw new LinkScreenshotError('failed', 'Chrome did not write a screenshot for that page.');
    }
    if (png.length > MAX_SCREENSHOT_BYTES) {
      throw new LinkScreenshotError('failed', 'Screenshot is too large (max 4 MB).');
    }
    const dims = pngDimensions(png);
    if (!dims) throw new LinkScreenshotError('failed', 'Chrome did not produce a PNG screenshot.');
    const durationMs = Math.max(0, now() - started);
    input.log?.(
      `[swipe] screenshot: url=${host} time=${durationMs}ms bytes=${png.length} dims=${dims.width}x${dims.height}`,
    );
    return {
      url: url.toString(),
      base64: png.toString('base64'),
      mimeType: 'image/png',
      width: dims.width,
      height: dims.height,
      durationMs,
    };
  } finally {
    await proxy?.close();
    await rm(dir, { recursive: true, force: true });
  }
}
