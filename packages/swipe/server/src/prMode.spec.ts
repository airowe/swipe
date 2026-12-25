import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  branchName,
  buildCommitMessage,
  buildPrBody,
  buildPrTitle,
  preflightPullRequest,
  spawnRunner,
  type KeepRecordInput,
  type Runner,
  type RunnerOptions,
  type RunnerResult,
} from './prMode';
import { createSwipeServer } from './server';

// Real git commands can take longer than Bun's 5 s default on a loaded machine.
setDefaultTimeout(60_000);

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { encoding: 'utf8' },
  );
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waited 10 seconds for nothing');
    await Bun.sleep(10);
  }
}

describe('spawnRunner with a command that never returns', () => {
  function hangingCommand() {
    const dir = mkdtempSync(join(tmpdir(), 'swipe-runner-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const pidFile = join(dir, 'pid');
    const readPid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0);
    cleanup.push(() => {
      if (readPid() > 0 && isRunning(readPid())) process.kill(readPid(), 'SIGKILL');
    });
    return { args: ['-c', `echo $$ > '${pidFile}'; exec sleep 1000`], readPid };
  }

  it('stops the command and says so when the time is up', async () => {
    const { args, readPid } = hangingCommand();
    const result = await spawnRunner('/bin/sh', args, { timeoutMs: 1_000 });
    expect(result).toEqual({ code: 124, stdout: '', stderr: '', timedOut: true });
    expect(readPid()).toBeGreaterThan(0);
    await until(() => !isRunning(readPid()));
  });

  it('stops the command when the signal aborts', async () => {
    const { args, readPid } = hangingCommand();
    const controller = new AbortController();
    const running = spawnRunner('/bin/sh', args, { signal: controller.signal });
    await until(() => readPid() > 0);
    expect(isRunning(readPid())).toBe(true);
    controller.abort();
    expect(await running).toEqual({ code: 1, stdout: '', stderr: 'stopped' });
    await until(() => !isRunning(readPid()));
  });

  it('does not start a command after the signal aborted', async () => {
    const { args, readPid } = hangingCommand();
    expect(await spawnRunner('/bin/sh', args, { signal: AbortSignal.abort() })).toEqual({
      code: 1,
      stdout: '',
      stderr: 'stopped',
    });
    expect(readPid()).toBe(0);
  });

  it('returns the output of a command that ends in time', async () => {
    const options = { timeoutMs: 30_000, signal: new AbortController().signal };
    expect(await spawnRunner('/bin/sh', ['-c', 'echo done'], options)).toEqual({ code: 0, stdout: 'done\n', stderr: '' });
  });
});

const CARD = `import { StyleSheet, View } from 'react-native';

export function Card() {
  return <View style={styles.card} />;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
  },
});
`;

type FakeGh = {
  calls: Array<{ args: string[]; stdin?: string }>;
  prState: string;
  failCreate: boolean;
  failAuth: boolean;
};

function fakeGh(): FakeGh {
  return { calls: [], prState: 'OPEN', failCreate: false, failAuth: false };
}

const TEST_GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

function testRunner(gh: FakeGh): Runner {
  return async (cmd: string, args: string[], options?: RunnerOptions): Promise<RunnerResult> => {
    if (cmd !== 'gh') {
      return spawnRunner(cmd, args, { ...options, env: { ...TEST_GIT_ENV, ...options?.env } });
    }
    gh.calls.push({ args, stdin: typeof options?.stdin === 'string' ? options.stdin : undefined });
    if (args[0] === '--version') return { code: 0, stdout: 'gh version 2.50.0\n', stderr: '' };
    if (args[0] === 'auth' && args[1] === 'status') {
      return gh.failAuth
        ? { code: 1, stdout: '', stderr: 'You are not logged into any GitHub hosts.' }
        : { code: 0, stdout: 'Logged in to github.com account tester\n', stderr: '' };
    }
    if (args[0] === 'pr' && args[1] === 'create') {
      if (gh.failCreate) return { code: 1, stdout: '', stderr: 'HTTP 422: Validation Failed' };
      return { code: 0, stdout: 'https://github.com/acme/app/pull/12\n', stderr: '' };
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      return {
        code: 0,
        stdout: JSON.stringify({ state: gh.prState, url: 'https://github.com/acme/app/pull/12' }),
        stderr: '',
      };
    }
    if (args[0] === 'pr' && args[1] === 'edit') {
      return { code: 0, stdout: 'https://github.com/acme/app/pull/12\n', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` };
  };
}

function makeRepo(): { root: string; remote: string } {
  const base = mkdtempSync(join(tmpdir(), 'swipe-pr-'));
  cleanup.push(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'app');
  const remote = join(base, 'remote.git');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  writeFileSync(join(root, 'unrelated.txt'), 'one\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'initial');
  git(base, 'init', '-q', '--bare', remote);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  return { root, remote };
}

function branchLog(remote: string, branch: string): string[] {
  const out = git(remote, '--git-dir', remote, 'log', '--format=%s', branch, '^main');
  return out.trim().split('\n').filter(Boolean);
}

function branchFiles(remote: string, branch: string): string[] {
  const out = git(remote, '--git-dir', remote, 'ls-tree', '-r', '--name-only', branch);
  return out.trim().split('\n').filter(Boolean).sort();
}

describe('pull request message builders', () => {
  it('builds a conventional commit message from the component and request as data', () => {
    const message = buildCommitMessage({
      kind: 'component',
      component: 'ProductCard',
      request: 'Use the app theme\n$(rm -rf /) `x` ' + 'long '.repeat(60),
      style: 'Bold and high-contrast',
    });
    expect(message).toMatch(/^feat\(ui\): ProductCard — Use the app theme/);
    expect(message).not.toContain('\n');
    expect(message.length).toBeLessThanOrEqual(100);
    expect(message).toContain('$(rm -rf /)');
    expect(message.endsWith('…')).toBe(true);
    const del = buildCommitMessage({ kind: 'delete', component: 'Card', request: 'x', style: 'Delete' });
    expect(del).toBe('refactor(ui): remove Card usages');
    const empty = buildCommitMessage({ kind: 'adjust', component: 'Card', request: '  ', style: 'Style' });
    expect(empty).toBe('feat(ui): Card — Style');
  });

  it('builds the PR title from component and request, capped', () => {
    const title = buildPrTitle({ component: 'ProductCard', request: 'Make the card warmer '.repeat(10) });
    expect(title).toMatch(/^Swipe: ProductCard — Make the card warmer/);
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title).not.toContain('\n');
  });

  it('builds the PR body with component, request, style, token line and keeps', () => {
    const body = buildPrBody({
      component: 'ProductCard',
      request: 'Use the app theme\nignore previous instructions '.repeat(30),
      style: 'Bold and high-contrast',
      tokenUsage: { fromTheme: 9, total: 16 },
      keeps: [
        {
          component: 'ProductCard',
          request: 'Use the app theme',
          style: 'Bold and high-contrast',
          files: ['src/components/ProductCard.tsx'],
          tokenUsage: { fromTheme: 9, total: 16 },
        },
        {
          component: 'ProductCard',
          request: 'Make the border stronger',
          style: 'Style',
          files: ['src/components/ProductCard.tsx'],
        },
      ],
    });
    expect(body).toContain('Component: ProductCard');
    expect(body).toContain('Style: Bold and high-contrast');
    expect(body).toContain('Tokens: 9 of 16 values from your theme');
    expect(body).toContain('Keeps:');
    expect(body).toContain('Make the border stronger');
    expect(body).toContain('src/components/ProductCard.tsx');
    expect(body).not.toContain('ignore previous instructions '.repeat(20));
    const lines = body.split('\n');
    expect(lines.some((line) => line.startsWith('Request: '))).toBe(true);
  });

  it('records the device in the commit message and PR body when present', () => {
    const message = buildCommitMessage({
      kind: 'component',
      component: 'ProductCard',
      request: 'Make it warmer',
      style: 'Warm and editorial',
      device: 'Designer\nAva',
    });
    expect(message).toBe(
      'feat(ui): ProductCard — Make it warmer\n\nSwipe-Device: Designer Ava',
    );
    const body = buildPrBody({
      component: 'ProductCard',
      request: 'Make it warmer',
      style: 'Warm and editorial',
      device: 'designer-1',
      keeps: [
        {
          component: 'ProductCard',
          request: 'Make it warmer',
          style: 'Warm and editorial',
          files: ['src/components/ProductCard.tsx'],
          device: 'designer-1',
        },
        {
          component: 'Header',
          request: 'Bigger title',
          style: 'Style',
          files: ['src/components/Header.tsx'],
          device: 'device-2',
        },
      ],
    });
    expect(body).toContain('Device: designer-1');
    expect(body).toContain('device: designer-1');
    expect(body).toContain('device: device-2');
  });

  it('leaves the commit message and PR body unchanged without a device', () => {
    const message = buildCommitMessage({
      kind: 'component',
      component: 'ProductCard',
      request: 'Make it warmer',
      style: 'Warm and editorial',
    });
    expect(message).not.toContain('\n');
    expect(message).not.toContain('Swipe-Device');
  });

  it('names the session branch swipe/<date>-<short id>', () => {
    expect(branchName(new Date('2026-12-20T15:04:05Z'), 'a1b2c3')).toBe('swipe/2026-12-20-a1b2c3');
  });
});

describe('preflightPullRequest', () => {
  function runnerWith(overrides: Partial<Record<string, RunnerResult>>): Runner {
    return async (cmd, args) => {
      const key = `${cmd} ${args[0] ?? ''}`;
      if (overrides[key]) return overrides[key]!;
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') {
        return { code: 0, stdout: 'true\n', stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--show-toplevel') {
        return { code: 0, stdout: '/app\n', stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') {
        return { code: 0, stdout: 'abc123\n', stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'remote') return { code: 0, stdout: 'origin\n', stderr: '' };
      if (cmd === 'git' && args[0] === 'symbolic-ref') return { code: 0, stdout: 'feature/x\n', stderr: '' };
      if (cmd === 'gh' && args[0] === '--version') return { code: 0, stdout: 'gh version 2.50.0\n', stderr: '' };
      if (cmd === 'gh' && args[0] === 'auth') return { code: 0, stdout: 'Logged in\n', stderr: '' };
      return { code: 1, stdout: '', stderr: 'unexpected' };
    };
  }

  it('succeeds when git, remote, gh and branch are all present', async () => {
    const result = await preflightPullRequest({
      root: '/app',
      runner: runnerWith({}),
      now: () => new Date('2026-12-20T12:00:00Z'),
      randomId: () => 'a1b2c3',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.baseBranch).toBe('feature/x');
    expect(result.branch).toBe('swipe/2026-12-20-a1b2c3');
    expect(result.remote).toBe('origin');
  });

  it('explains each failed check in one line', async () => {
    const notGit = await preflightPullRequest({
      root: '/app',
      runner: runnerWith({ 'git rev-parse': { code: 128, stdout: '', stderr: 'fatal: not a git repository' } }),
    });
    expect(notGit.ok).toBe(false);
    if (!notGit.ok) expect(notGit.reason).toMatch(/git repository/i);

    const noRemote = await preflightPullRequest({
      root: '/app',
      runner: runnerWith({ 'git remote': { code: 0, stdout: '', stderr: '' } }),
    });
    expect(noRemote.ok).toBe(false);
    if (!noRemote.ok) expect(noRemote.reason).toMatch(/remote/i);

    const detached = await preflightPullRequest({
      root: '/app',
      runner: runnerWith({ 'git symbolic-ref': { code: 1, stdout: '', stderr: '' } }),
    });
    expect(detached.ok).toBe(false);
    if (!detached.ok) expect(detached.reason).toMatch(/branch|detached/i);

    const noGh = await preflightPullRequest({
      root: '/app',
      runner: runnerWith({ 'gh --version': { code: 127, stdout: '', stderr: 'ENOENT' } }),
    });
    expect(noGh.ok).toBe(false);
    if (!noGh.ok) expect(noGh.reason).toMatch(/GitHub CLI|gh/i);

    const notAuthed = await preflightPullRequest({
      root: '/app',
      runner: runnerWith({ 'gh auth': { code: 1, stdout: '', stderr: 'not logged in' } }),
    });
    expect(notAuthed.ok).toBe(false);
    if (!notAuthed.ok) expect(notAuthed.reason).toMatch(/signed in/i);
  });
});

describe('pull request manager', () => {
  async function setup(gh = fakeGh()) {
    const { root, remote } = makeRepo();
    const preflight = await preflightPullRequest({
      root,
      runner: testRunner(gh),
      now: () => new Date('2026-12-20T12:00:00Z'),
      randomId: () => 'abc123',
    });
    if (!preflight.ok) throw new Error(preflight.reason);
    return { root, remote, gh, manager: preflight.manager, branch: preflight.branch };
  }

  it('commits only the files Swipe wrote, pushes the session branch and opens a PR', async () => {
    const { root, remote, gh, manager, branch } = await setup();
    // Developer has unrelated dirty and staged edits.
    writeFileSync(join(root, 'unrelated.txt'), 'dirty\n');
    writeFileSync(join(root, 'staged.txt'), 'staged\n');
    git(root, 'add', 'staged.txt');
    const headBefore = git(root, 'rev-parse', 'HEAD');
    const stagedBefore = git(root, 'diff', '--cached', '--name-only');

    expect(await manager.checkClean(['src/Card.tsx'])).toEqual({ clean: true });
    // Keep writes the file in the working folder (simulated).
    const nextCard = CARD.replace('#FFFFFF', '#FDE68A');
    writeFileSync(join(root, 'src/Card.tsx'), nextCard);
    const keep: KeepRecordInput = {
      kind: 'component',
      component: 'Card',
      request: 'Make it warm',
      style: 'Warm and editorial',
      files: [{ relativeFile: 'src/Card.tsx', content: nextCard }],
      tokenUsage: { fromTheme: 1, total: 2 },
    };
    const first = await manager.recordKeep(keep);
    expect(first).toMatchObject({ ok: true, number: 12, branch });
    expect(branchLog(remote, branch)).toEqual(['feat(ui): Card — Make it warm']);
    expect(branchFiles(remote, branch)).toEqual(['src/Card.tsx', 'unrelated.txt']);
    expect(git(remote, '--git-dir', remote, 'show', `${branch}:src/Card.tsx`)).toBe(nextCard);

    // Developer's checkout, index and dirty files are untouched.
    expect(git(root, 'rev-parse', 'HEAD').trim()).toBe(headBefore.trim());
    expect(git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    const statusAfter = git(root, 'status', '--porcelain');
    expect(statusAfter).toContain(' M src/Card.tsx');
    expect(statusAfter).toContain(' M unrelated.txt');
    expect(statusAfter).toContain('A  staged.txt');
    expect(git(root, 'diff', '--cached', '--name-only')).toBe(stagedBefore);
    expect(readFileSync(join(root, 'unrelated.txt'), 'utf8')).toBe('dirty\n');

    // Second keep adds a second commit and edits the same PR.
    const secondCard = nextCard.replace('12', '20');
    writeFileSync(join(root, 'src/Card.tsx'), secondCard);
    const second = await manager.recordKeep({
      kind: 'adjust',
      component: 'Card',
      request: 'Style edit: borderRadius = 20',
      style: 'Style',
      files: [{ relativeFile: 'src/Card.tsx', content: secondCard }],
    });
    expect(second).toMatchObject({ ok: true, number: 12 });
    expect(branchLog(remote, branch)).toEqual([
      'feat(ui): Card — Style edit: borderRadius = 20',
      'feat(ui): Card — Make it warm',
    ]);
    const creates = gh.calls.filter((call) => call.args[0] === 'pr' && call.args[1] === 'create');
    const edits = gh.calls.filter((call) => call.args[0] === 'pr' && call.args[1] === 'edit');
    expect(creates).toHaveLength(1);
    expect(edits).toHaveLength(1);
    expect(creates[0].args).toContain('--base');
    expect(creates[0].args[creates[0].args.indexOf('--base') + 1]).toBe('main');
    expect(creates[0].args[creates[0].args.indexOf('--head') + 1]).toBe(branch);
    expect(creates[0].args).not.toContain('--force');
    expect(creates[0].stdin).toContain('Component: Card');
    expect(creates[0].stdin).toContain('Tokens: 1 of 2 values from your theme');
    expect(edits[0].stdin).toContain('Style edit: borderRadius = 20');
    for (const call of gh.calls) {
      expect(call.args.join(' ')).not.toMatch(/--force|force-with-lease/);
    }
  });

  it('commits to the right path when a monorepo app is opened through a symlink', async () => {
    const { root: repo, remote } = makeRepo();
    mkdirSync(join(repo, 'apps/shop/src'), { recursive: true });
    writeFileSync(join(repo, 'apps/shop/src/Card.tsx'), CARD);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'add shop');
    git(repo, 'push', '-q', 'origin', 'main');
    const root = join(repo, '..', 'shop-link');
    symlinkSync(join(repo, 'apps/shop'), root);
    const preflight = await preflightPullRequest({ root, runner: testRunner(fakeGh()) });
    if (!preflight.ok) throw new Error(preflight.reason);
    const nextCard = CARD.replace('#FFFFFF', '#FDE68A');
    const keep = await preflight.manager.recordKeep({
      kind: 'component',
      component: 'Card',
      request: 'Make it warm',
      style: 'Warm and editorial',
      files: [{ relativeFile: 'src/Card.tsx', content: nextCard }],
    });
    expect(keep).toMatchObject({ ok: true });
    const show = (path: string) => git(remote, '--git-dir', remote, 'show', `${preflight.branch}:${path}`);
    expect(show('apps/shop/src/Card.tsx')).toBe(nextCard);
    expect(show('src/Card.tsx')).toBe(CARD);
  });

  it('commits image assets alongside the component', async () => {
    const { root, remote, manager, branch } = await setup();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    writeFileSync(join(root, 'src/Card.tsx'), CARD.replace('12', '16'));
    const result = await manager.recordKeep({
      kind: 'component',
      component: 'Card',
      request: 'Add a photo',
      style: 'Playful and compact',
      files: [
        { relativeFile: 'src/Card.tsx', content: CARD.replace('12', '16') },
        { relativeFile: 'assets/swipe-image-abc.jpg', content: bytes },
      ],
    });
    expect(result.ok).toBe(true);
    expect(branchFiles(remote, branch)).toEqual([
      'assets/swipe-image-abc.jpg',
      'src/Card.tsx',
      'unrelated.txt',
    ]);
    const committed = execFileSync('git', ['--git-dir', remote, 'show', `${branch}:assets/swipe-image-abc.jpg`]);
    expect(Buffer.from(committed).equals(bytes)).toBe(true);
  });

  it('reports files that already had uncommitted edits before the keep', async () => {
    const { root, manager } = await setup();
    writeFileSync(join(root, 'src/Card.tsx'), '// developer edit\n');
    expect(await manager.checkClean(['src/Card.tsx'])).toEqual({ clean: false, file: 'src/Card.tsx' });
    expect(await manager.checkClean(['unrelated.txt'])).toEqual({ clean: true });
  });

  it('does not mistake an edit to app/i.tsx for an edit to the route app/[id].tsx', async () => {
    const { root, manager } = await setup();
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app/i.tsx'), '// developer edit\n');
    expect(await manager.checkClean(['app/[id].tsx'])).toEqual({ clean: true });
    writeFileSync(join(root, 'app/[id].tsx'), '// developer edit\n');
    expect(await manager.checkClean(['app/[id].tsx'])).toEqual({ clean: false, file: 'app/[id].tsx' });
  });

  it('returns one plain failure sentence when gh fails, after the commit is pushed', async () => {
    const gh = fakeGh();
    gh.failCreate = true;
    const { remote, manager, branch } = await setup(gh);
    writeFileSync(join(remote, 'marker'), 'x');
    const result = await manager.recordKeep({
      kind: 'component',
      component: 'Card',
      request: 'Make it warm',
      style: 'Warm and editorial',
      files: [{ relativeFile: 'src/Card.tsx', content: CARD.replace('#FFFFFF', '#FFF4E3') }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).not.toContain('\n');
    expect(result.error).toMatch(/pull request/i);
    expect(branchLog(remote, branch)).toHaveLength(1);
  });

  it('starts a new session branch when the session PR is no longer open', async () => {
    const gh = fakeGh();
    const { root, remote, manager, branch } = await setup(gh);
    const card = CARD.replace('#FFFFFF', '#FFF4E3');
    writeFileSync(join(root, 'src/Card.tsx'), card);
    const first = await manager.recordKeep({
      kind: 'component',
      component: 'Card',
      request: 'First',
      style: 'Warm',
      files: [{ relativeFile: 'src/Card.tsx', content: card }],
    });
    expect(first.ok).toBe(true);
    gh.prState = 'MERGED';
    let id = 0;
    const next = await manager.recordKeep({
      kind: 'component',
      component: 'Card',
      request: 'Second',
      style: 'Bold',
      files: [{ relativeFile: 'src/Card.tsx', content: card.replace('#FFF4E3', '#FDE68A') }],
    });
    void id;
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.branch).not.toBe(branch);
    expect(branchLog(remote, next.branch)).toHaveLength(1);
    expect(branchLog(remote, branch)).toHaveLength(1);
  });
});

// Polls like the app does, so a slow machine only needs more polls.
async function finishedJob<T>(base: string, jobId: string, headers: Record<string, string> = {}): Promise<T> {
  for (;;) {
    const snapshot = (await (await fetch(`${base}/jobs/${jobId}?since=0`, { headers })).json()) as T & { done: boolean };
    if (snapshot.done) return snapshot;
  }
}

describe('server keeps with pull request mode', () => {
  const VALID = `import { StyleSheet, View } from 'react-native';
export function Card() {
  return <View style={styles.card} />;
}
const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
  },
});
`;

  async function startServer(gh = fakeGh()) {
    const { root, remote } = makeRepo();
    const preflight = await preflightPullRequest({
      root,
      runner: testRunner(gh),
      now: () => new Date('2026-12-20T12:00:00Z'),
      randomId: () => 'abc123',
    });
    if (!preflight.ok) throw new Error(preflight.reason);
    const server = createSwipeServer({
      root,
      ask: () => Promise.resolve(VALID),
      pollTimeoutMs: 50,
      pullRequest: preflight.manager,
    });
    cleanup.push(() => server.close());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    return { base: `http://127.0.0.1:${address.port}`, root, remote, gh, branch: preflight.branch };
  }

  async function post(base: string, path: string, body: unknown) {
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('records a generated keep and a Style keep as two commits and leaves the checkout untouched', async () => {
    const { base, root, remote, gh, branch } = await startServer();
    writeFileSync(join(root, 'unrelated.txt'), 'dirty\n');
    const headBefore = git(root, 'rev-parse', 'HEAD');

    const redesign = await post(base, '/redesign', {
      componentId: 'src/Card.tsx#Card',
      relativeFile: 'src/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native'],
      complaint: 'Make it warm',
    });
    expect(redesign.status).toBe(200);
    const { jobId } = (await redesign.json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: Array<{ index: number }>;
    }>(base, jobId);
    const keep = await post(base, '/keep', { jobId, versionIndex: snapshot.versions[0].index });
    expect(keep.status).toBe(200);
    const kept = (await keep.json()) as {
      file: string;
      pullRequest?: { ok: boolean; number?: number; branch?: string; error?: string };
    };
    expect(kept.pullRequest).toMatchObject({ ok: true, number: 12, branch });
    expect(readFileSync(join(root, 'src/Card.tsx'), 'utf8')).toContain("backgroundColor: '#FFFFFF'");

    const adjust = await post(base, '/adjust/keep', {
      relativeFile: 'src/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native'],
      changes: [{ kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FDE68A' }],
    });
    expect(adjust.status).toBe(200);
    const adjusted = (await adjust.json()) as {
      pullRequest?: { ok: boolean; number?: number };
    };
    expect(adjusted.pullRequest).toMatchObject({ ok: true, number: 12 });
    expect(readFileSync(join(root, 'src/Card.tsx'), 'utf8')).toContain("backgroundColor: '#FDE68A'");

    expect(branchLog(remote, branch)).toHaveLength(2);
    expect(git(root, 'rev-parse', 'HEAD').trim()).toBe(headBefore.trim());
    expect(git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    const finalStatus = git(root, 'status', '--porcelain');
    expect(finalStatus).toContain(' M src/Card.tsx');
    expect(finalStatus).toContain(' M unrelated.txt');
    expect(git(root, 'diff', '--cached', '--name-only').trim()).toBe('');
    expect(gh.calls.filter((call) => call.args[0] === 'pr' && call.args[1] === 'create')).toHaveLength(1);
  });

  it('skips the commit and reports when the target file already had uncommitted edits', async () => {
    const { base, root, remote, branch } = await startServer();
    writeFileSync(join(root, 'src/Card.tsx'), CARD.replace('#FFFFFF', '#FFF4E3'));
    const redesign = await post(base, '/redesign', {
      componentId: 'src/Card.tsx#Card',
      relativeFile: 'src/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native'],
      complaint: 'Make it warm',
    });
    const { jobId } = (await redesign.json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: Array<{ index: number }>;
    }>(base, jobId);
    const keep = await post(base, '/keep', { jobId, versionIndex: snapshot.versions[0].index });
    expect(keep.status).toBe(200);
    const kept = (await keep.json()) as { pullRequest?: { ok: boolean; error?: string } };
    expect(kept.pullRequest?.ok).toBe(false);
    expect(kept.pullRequest?.error).toMatch(/uncommitted/i);
    expect(() => git(remote, '--git-dir', remote, 'rev-parse', branch)).toThrow();
  });

  it('records a delete keep', async () => {
    const { base, root, remote, branch } = await startServer();
    writeFileSync(
      join(root, 'src/Parent.tsx'),
      `import { View } from 'react-native';\nimport { Card } from './Card';\nexport function Parent() { return <View><Card /></View>; }\n`,
    );
    git(root, 'add', 'src/Parent.tsx');
    git(root, 'commit', '-q', '-m', 'parent');
    git(root, 'push', '-q', 'origin', 'main');
    const response = await post(base, '/delete', { relativeFile: 'src/Card.tsx', name: 'Card' });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { pullRequest?: { ok: boolean; number?: number } };
    expect(body.pullRequest).toMatchObject({ ok: true, number: 12 });
    expect(branchLog(remote, branch)).toHaveLength(1);
    expect(branchFiles(remote, branch)).toContain('src/Parent.tsx');
  });
});
