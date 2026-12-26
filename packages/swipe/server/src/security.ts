import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { lstat, readlink, realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export function generateToken(): string {
  return randomBytes(24).toString('hex');
}

export function writeTokenFile(path: string, token: string): void {
  if (existsSync(path)) chmodSync(path, 0o600);
  writeFileSync(path, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
}

export function constantTimeEqual(expected: string, provided: string | undefined): boolean {
  const expectedHash = createHash('sha256').update(expected, 'utf8').digest();
  const providedHash = createHash('sha256').update(provided ?? '', 'utf8').digest();
  return timingSafeEqual(expectedHash, providedHash) && provided !== undefined;
}

export type RateLimiterOptions = {
  maxFailures?: number;
  windowMs?: number;
  lockoutMs?: number;
  maxAddresses?: number;
  now?: () => number;
};

export type RateLimitStatus = { allowed: true } | { allowed: false; retryAfterMs: number };

type Entry = { failures: number[]; lockedUntil: number };

export class RateLimiter {
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;
  private readonly maxAddresses: number;
  private readonly now: () => number;
  // Ordered from the oldest to the newest failure.
  private readonly entries = new Map<string, Entry>();
  private nextSweep = 0;

  constructor(options: RateLimiterOptions = {}) {
    this.maxFailures = options.maxFailures ?? 5;
    this.windowMs = options.windowMs ?? 60_000;
    this.lockoutMs = options.lockoutMs ?? 60_000;
    this.maxAddresses = options.maxAddresses ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  check(address: string): RateLimitStatus {
    const entry = this.entries.get(address);
    if (!entry) return { allowed: true };
    const now = this.now();
    if (entry.lockedUntil > now) {
      return { allowed: false, retryAfterMs: entry.lockedUntil - now };
    }
    if (entry.lockedUntil > 0) {
      this.entries.delete(address);
    }
    return { allowed: true };
  }

  fail(address: string): void {
    const now = this.now();
    this.sweep(now);
    const entry = this.entries.get(address) ?? { failures: [], lockedUntil: 0 };
    if (entry.lockedUntil > now) return;
    entry.failures = entry.failures.filter((time) => now - time < this.windowMs);
    entry.failures.push(now);
    if (entry.failures.length >= this.maxFailures) {
      entry.lockedUntil = now + this.lockoutMs;
      entry.failures = [];
    }
    this.entries.delete(address);
    this.entries.set(address, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxAddresses) break;
      this.entries.delete(oldest);
    }
  }

  reset(address: string): void {
    this.entries.delete(address);
  }

  // At most once per window, so a flood of new addresses stays cheap.
  private sweep(now: number): void {
    if (now < this.nextSweep) return;
    this.nextSweep = now + this.windowMs;
    for (const [address, entry] of this.entries) {
      const lastFailure = entry.failures.at(-1);
      const counting = lastFailure !== undefined && now - lastFailure < this.windowMs;
      if (!counting && entry.lockedUntil <= now) this.entries.delete(address);
    }
  }
}

function isLoopback(address: string): boolean {
  return address === '::1' || /^127\./.test(address);
}

export function clientAddress(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress: string | undefined,
  options: { trustProxy?: boolean } = {},
): string {
  const peer = remoteAddress ? remoteAddress.replace(/^::ffff:/, '') : undefined;
  if (options.trustProxy && peer && isLoopback(peer)) {
    const header = headers['cf-connecting-ip'];
    const forwarded = Array.isArray(header) ? header[0] : header;
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.trim();
  }
  return peer || 'unknown';
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || (isIP(hostname) !== 0 && isLoopback(hostname));
}

// For a server with no token: a web page can post to it (its Origin gives it
// away) or rebind its own DNS name to 127.0.0.1 (the Host is then that name).
// An IP address in Host cannot be rebound; the Android emulator sends 10.0.2.2.
export function isTrustedLocalRequest(headers: { host?: string; origin?: string }): boolean {
  if (headers.host !== undefined) {
    const host = hostnameOf(`http://${headers.host}`);
    if (host === null || (isIP(host) === 0 && !isLoopbackHostname(host))) return false;
  }
  if (headers.origin === undefined) return true;
  const origin = hostnameOf(headers.origin);
  return origin !== null && isLoopbackHostname(origin);
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('node_modules');
}

async function followDanglingSymlinks(target: string): Promise<string | null> {
  let current = target;
  for (let depth = 0; depth < 40; depth += 1) {
    let stats;
    try {
      stats = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return current;
      throw error;
    }
    if (!stats.isSymbolicLink()) return current;
    const destination = await readlink(current);
    current = resolve(dirname(current), destination);
  }
  return null;
}

export async function resolveInsideRoot(root: string, relativeFile: string): Promise<string | null> {
  if (!relativeFile || isAbsolute(relativeFile)) return null;
  let rootReal: string;
  try {
    rootReal = await realpath(root);
  } catch {
    return null;
  }
  const target = resolve(rootReal, relativeFile);
  if (!isInside(rootReal, target)) return null;
  try {
    const real = await realpath(target);
    return isInside(rootReal, real) ? real : null;
  } catch {
    // The file does not exist yet (or a symlink is dangling): follow any
    // dangling links, then resolve the nearest existing ancestor.
  }
  let resolved: string | null;
  try {
    resolved = await followDanglingSymlinks(target);
  } catch {
    return null;
  }
  if (!resolved) return null;
  let current = resolved;
  const missing: string[] = [];
  for (;;) {
    const parent = resolve(current, '..');
    if (parent === current) return null;
    missing.unshift(relative(parent, current));
    current = parent;
    try {
      const realParent = await realpath(current);
      const finalPath = join(realParent, ...missing);
      return isInside(rootReal, finalPath) ? finalPath : null;
    } catch {
      // keep walking up
    }
  }
}

const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts']);

export const TOOL_FILE_ERROR =
  'relativeFile must be an app file, not a config, dotfile or server file that tools run on your computer';

// Metro, Babel, Expo and linters run *.config.* files and dotfiles, and Expo
// Router runs +api, +html and +middleware files, all outside the app. Editing
// one would let a paired device run code on the developer's computer.
const TOOL_FILE = /\.config\.[^/]+$|(^|\/)\.|\+(api|html|middleware)\.[^/]+$/i;

export type SourceFileResult = { ok: true; target: string } | { ok: false; error: string };

// The file a request names for reading or editing. Only code qualifies, so a
// paired device cannot read .env or the server token out of the project; the
// name is checked after symlinks are followed.
export async function resolveSourceFile(root: string, relativeFile: string): Promise<SourceFileResult> {
  const target = await resolveInsideRoot(root, relativeFile);
  if (!target) return { ok: false, error: 'relativeFile must be inside the project root' };
  if (!SOURCE_EXTENSIONS.has(extname(target).toLowerCase())) {
    return { ok: false, error: 'relativeFile must be a JavaScript or TypeScript source file' };
  }
  const realFile = relative(await realpath(root), target).split(sep).join('/');
  if (TOOL_FILE.test(realFile)) return { ok: false, error: TOOL_FILE_ERROR };
  return { ok: true, target };
}
