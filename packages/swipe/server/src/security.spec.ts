import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import {
  RateLimiter,
  clientAddress,
  constantTimeEqual,
  isTrustedLocalRequest,
  resolveInsideRoot,
  resolveSourceFile,
  TOOL_FILE_ERROR,
  writeTokenFile,
} from './security';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

describe('constantTimeEqual', () => {
  it('compares strings in constant time semantics', () => {
    expect(constantTimeEqual('secret-token', 'secret-token')).toBe(true);
    expect(constantTimeEqual('secret-token', 'secret-tokeN')).toBe(false);
    expect(constantTimeEqual('secret-token', 'short')).toBe(false);
    expect(constantTimeEqual('secret-token', undefined)).toBe(false);
    expect(constantTimeEqual('secret-token', '')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(constantTimeEqual('', undefined)).toBe(false);
  });
});

describe('writeTokenFile', () => {
  it.each([
    ['a new file', undefined],
    ['a world-readable file from an earlier run', 0o644],
  ])('leaves %s readable by its owner only', (_label, existingMode) => {
    const dir = mkdtempSync(join(tmpdir(), 'swipe-token-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, '.swipe-token');
    if (existingMode !== undefined) writeFileSync(path, 'old', { mode: existingMode });
    writeTokenFile(path, 'new-token');
    expect(readFileSync(path, 'utf8')).toBe('new-token\n');
    expect((statSync(path).mode & 0o777).toString(8)).toBe('600');
  });
});

describe('RateLimiter', () => {
  it('locks out after repeated failures and allows again after the lockout', () => {
    let now = 1_000;
    const limiter = new RateLimiter({ maxFailures: 3, windowMs: 10_000, lockoutMs: 5_000, now: () => now });
    expect(limiter.check('1.2.3.4').allowed).toBe(true);
    limiter.fail('1.2.3.4');
    limiter.fail('1.2.3.4');
    expect(limiter.check('1.2.3.4').allowed).toBe(true);
    limiter.fail('1.2.3.4');
    const locked = limiter.check('1.2.3.4');
    expect(locked.allowed).toBe(false);
    if (!locked.allowed) expect(locked.retryAfterMs).toBe(5_000);
    expect(limiter.check('5.6.7.8').allowed).toBe(true);
    now += 5_001;
    expect(limiter.check('1.2.3.4').allowed).toBe(true);
  });

  it('forgets failures older than the window', () => {
    let now = 0;
    const limiter = new RateLimiter({ maxFailures: 2, windowMs: 1_000, lockoutMs: 5_000, now: () => now });
    limiter.fail('a');
    now = 2_000;
    limiter.fail('a');
    expect(limiter.check('a').allowed).toBe(true);
  });

  it('does not extend a lockout for failures made during it', () => {
    let now = 0;
    const limiter = new RateLimiter({ maxFailures: 1, lockoutMs: 5_000, now: () => now });
    limiter.fail('a');
    now = 3_000;
    limiter.fail('a');
    now = 5_000;
    expect(limiter.check('a').allowed).toBe(true);
  });

  it('resets after a successful attempt', () => {
    const limiter = new RateLimiter({ maxFailures: 2, lockoutMs: 5_000 });
    limiter.fail('a');
    limiter.reset('a');
    limiter.fail('a');
    expect(limiter.check('a').allowed).toBe(true);
  });
});

describe('RateLimiter memory', () => {
  const WINDOW_MS = 1_000;
  const LOCKOUT_MS = 5_000;

  it('forgets addresses whose failures and lockout have expired', () => {
    let now = 0;
    const limiter = new RateLimiter({ maxFailures: 2, windowMs: WINDOW_MS, lockoutMs: LOCKOUT_MS, now: () => now });
    for (let i = 0; i < 100; i += 1) limiter.fail(`one-off-${i}`);
    limiter.fail('locked');
    limiter.fail('locked');
    expect(limiter.size).toBe(101);

    now = WINDOW_MS;
    limiter.fail('late');
    expect(limiter.size).toBe(2);
    expect(limiter.check('locked')).toEqual({ allowed: false, retryAfterMs: LOCKOUT_MS - WINDOW_MS });

    now = LOCKOUT_MS;
    limiter.fail('later');
    expect(limiter.size).toBe(1);
  });

  it('caps the addresses held within one window, dropping the oldest failure first', () => {
    const limiter = new RateLimiter({ maxFailures: 2, maxAddresses: 3, now: () => 0 });
    for (const address of ['a', 'b', 'c']) limiter.fail(address);
    limiter.fail('a');
    limiter.fail('d');
    expect(limiter.size).toBe(3);
    expect(limiter.check('a').allowed).toBe(false);
    limiter.fail('b');
    expect(limiter.check('b').allowed).toBe(true);
  });
});

describe('clientAddress', () => {
  it('trusts CF-Connecting-IP only from a loopback peer when proxy trust is enabled', () => {
    expect(
      clientAddress({ 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1', { trustProxy: true }),
    ).toBe('203.0.113.9');
    expect(
      clientAddress({ 'cf-connecting-ip': ['203.0.113.9'] }, '::ffff:127.0.0.1', { trustProxy: true }),
    ).toBe('203.0.113.9');
    expect(
      clientAddress({ 'cf-connecting-ip': '203.0.113.9' }, '192.168.1.5', { trustProxy: true }),
    ).toBe('192.168.1.5');
    expect(clientAddress({ 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1')).toBe('127.0.0.1');
    expect(
      clientAddress({ 'cf-connecting-ip': '203.0.113.9' }, '127.0.0.1', { trustProxy: false }),
    ).toBe('127.0.0.1');
    expect(clientAddress({}, '::ffff:192.168.1.5')).toBe('192.168.1.5');
    expect(clientAddress({}, undefined)).toBe('unknown');
  });
});

describe('isTrustedLocalRequest', () => {
  it.each([
    ['a .localhost name', { host: 'app.localhost:4318', origin: 'http://app.localhost:8081' }, true],
    ['a DNS name that only ends in localhost', { host: 'evil-localhost:4318' }, false],
    ['an origin that only ends in localhost', { host: 'localhost:4318', origin: 'http://evil-localhost' }, false],
    ['a Host that is not a host name', { host: 'not a host' }, false],
  ])('judges %s', (_label, headers, trusted) => {
    expect(isTrustedLocalRequest(headers)).toBe(trusted);
  });
});

describe('resolveInsideRoot', () => {
  function fixture() {
    const base = mkdtempSync(join(tmpdir(), 'swipe-sec-'));
    cleanup.push(() => rmSync(base, { recursive: true, force: true }));
    const root = join(base, 'app');
    const outside = join(base, 'outside');
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(root, 'src/Card.tsx'), 'card');
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    symlinkSync(join(outside, 'secret.txt'), join(root, 'src/leak.tsx'));
    symlinkSync(outside, join(root, 'escape'));
    symlinkSync(join(outside, 'missing.txt'), join(root, 'src/dangling-leak.tsx'));
    symlinkSync(join(root, 'src/missing-inside.tsx'), join(root, 'src/dangling-inside.tsx'));
    return { base, root, outside };
  }

  it('resolves a normal file inside the root', async () => {
    const { root } = fixture();
    const resolved = await resolveInsideRoot(root, 'src/Card.tsx');
    expect(resolved).not.toBeNull();
    expect(resolved!.endsWith('/src/Card.tsx')).toBe(true);
  });

  it('allows a new file under an existing directory inside the root', async () => {
    const { root } = fixture();
    const resolved = await resolveInsideRoot(root, 'assets/swipe-image-abc.jpg');
    expect(resolved).not.toBeNull();
    expect(resolved!.endsWith('/assets/swipe-image-abc.jpg')).toBe(true);
  });

  it('rejects traversal, absolute paths, node_modules and symlink escapes', async () => {
    const { root, outside } = fixture();
    expect(await resolveInsideRoot(root, '../outside/secret.txt')).toBeNull();
    expect(await resolveInsideRoot(root, 'src/../../outside/secret.txt')).toBeNull();
    expect(await resolveInsideRoot(root, join(outside, 'secret.txt'))).toBeNull();
    expect(await resolveInsideRoot(root, 'node_modules/pkg/index.js')).toBeNull();
    expect(await resolveInsideRoot(root, 'src/leak.tsx')).toBeNull();
    expect(await resolveInsideRoot(root, 'escape/secret.txt')).toBeNull();
    expect(await resolveInsideRoot(root, 'escape/new-file.txt')).toBeNull();
    expect(await resolveInsideRoot(root, '')).toBeNull();
    expect(await resolveInsideRoot(root, '.')).toBeNull();
    expect(await resolveInsideRoot(root, join(realpathSync(root), 'src/Card.tsx'))).toBeNull();
  });

  it('rejects a dangling symlink that points outside the root', async () => {
    const { root } = fixture();
    expect(await resolveInsideRoot(root, 'src/dangling-leak.tsx')).toBeNull();
  });

  it('rejects a symlink that points at itself', async () => {
    const { root } = fixture();
    symlinkSync(join(root, 'src/loop.tsx'), join(root, 'src/loop.tsx'));
    expect(await resolveInsideRoot(root, 'src/loop.tsx')).toBeNull();
  });

  it('accepts a source file with an upper-case extension', async () => {
    const { root } = fixture();
    writeFileSync(join(root, 'src/Legacy.JSX'), 'legacy');
    expect(await resolveSourceFile(root, 'src/Legacy.JSX')).toMatchObject({ ok: true });
  });

  it.each([
    'metro.config.js',
    'babel.config.cjs',
    'app.config.ts',
    'Metro.Config.JS',
    'apps/mobile/tailwind.config.ts',
    'metro.config.local.js',
    '.eslintrc.js',
    '.storybook/preview.tsx',
    'app/users+api.ts',
    'app/+html.tsx',
    'app/+middleware.ts',
  ])('refuses %s, which tools run on the computer', async (file) => {
    const { root } = fixture();
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), 'export default {};');
    expect(await resolveSourceFile(root, file)).toEqual({ ok: false, error: TOOL_FILE_ERROR });
  });

  it('refuses a component path that links to a config file', async () => {
    const { root } = fixture();
    writeFileSync(join(root, 'metro.config.js'), 'module.exports = {};');
    symlinkSync(join(root, 'metro.config.js'), join(root, 'src/Linked.js'));
    expect(await resolveSourceFile(root, 'src/Linked.js')).toEqual({ ok: false, error: TOOL_FILE_ERROR });
  });

  it.each([
    'src/ConfigPanel.tsx',
    'src/config.ts',
    'src/config/Settings.tsx',
    'app/+not-found.tsx',
    'app/(tabs)/[id].tsx',
    'src/Card.ios.tsx',
  ])('accepts %s, an ordinary app file', async (file) => {
    const { root } = fixture();
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), 'export default null;');
    expect(await resolveSourceFile(root, file)).toMatchObject({ ok: true });
  });

  it('accepts app files when the project itself sits in a dot folder', async () => {
    const { base } = fixture();
    const root = join(base, '.worktrees/app');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'App.tsx'), 'export default null;');
    expect(await resolveSourceFile(root, 'App.tsx')).toMatchObject({ ok: true });
  });

  it('resolves a dangling symlink that points inside the root to its destination', async () => {
    const { root } = fixture();
    const resolved = await resolveInsideRoot(root, 'src/dangling-inside.tsx');
    expect(resolved).not.toBeNull();
    expect(resolved!.endsWith('/src/missing-inside.tsx')).toBe(true);
  });
});
