import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

export type RunnerResult = { code: number; stdout: string; stderr: string; timedOut?: true };
export type RunnerOptions = {
  cwd?: string;
  stdin?: string | Uint8Array;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  signal?: AbortSignal;
};
export type Runner = (cmd: string, args: string[], options?: RunnerOptions) => Promise<RunnerResult>;

// The exit code of timeout(1) when the time is up.
const TIMED_OUT_CODE = 124;

const NON_INTERACTIVE_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
};

export function spawnRunner(
  cmd: string,
  args: string[],
  options: RunnerOptions = {},
): Promise<RunnerResult> {
  const { signal, timeoutMs } = options;
  if (signal?.aborted) return Promise.resolve({ code: 1, stdout: '', stderr: 'stopped' });
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd,
      env: { ...process.env, ...NON_INTERACTIVE_ENV, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: RunnerResult) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const stop = (result: RunnerResult) => {
      child.kill('SIGKILL');
      // A process the command started may still hold these pipes open.
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(result);
    };
    const onAbort = () => stop({ code: 1, stdout, stderr: `${stderr}stopped` });
    signal?.addEventListener('abort', onAbort);
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => stop({ code: TIMED_OUT_CODE, stdout, stderr, timedOut: true }), timeoutMs);
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      finish({ code: 127, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on('close', (code) => {
      finish({ code: code ?? 1, stdout, stderr });
    });
    if (options.stdin !== undefined) child.stdin?.end(options.stdin);
    else child.stdin?.end();
  });
}

export type KeepKind = 'component' | 'adjust' | 'delete' | 'app';

export type TokenUsage = { fromTheme: number; total: number };

export type KeepRecordInput = {
  kind: KeepKind;
  component: string;
  request: string;
  style: string;
  files: Array<{ relativeFile: string; content: string | Uint8Array }>;
  tokenUsage?: TokenUsage;
  device?: string;
};

export type KeepSummary = {
  component: string;
  request: string;
  style: string;
  files: string[];
  tokenUsage?: TokenUsage;
  device?: string;
};

export type PullRequestOutcome =
  | { ok: true; number: number; url: string; branch: string }
  | { ok: false; error: string };

export type PullRequestManager = {
  baseBranch: string;
  branch: string;
  checkClean: (
    relativeFiles: string[],
  ) => Promise<{ clean: true } | { clean: false; file: string }>;
  recordKeep: (input: KeepRecordInput) => Promise<PullRequestOutcome>;
};

export type PreflightResult =
  | { ok: true; manager: PullRequestManager; baseBranch: string; branch: string; remote: string }
  | { ok: false; reason: string };

export function sanitizeText(value: string, max: number): string {
  const cleaned = value
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function sanitizeComponent(value: string): string {
  const cleaned = sanitizeText(value, 40).replace(/[^A-Za-z0-9_.-]/g, '');
  return cleaned || 'component';
}

export function branchName(date: Date, id: string): string {
  const day = date.toISOString().slice(0, 10);
  const safe = id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'session';
  return `swipe/${day}-${safe}`;
}

export function sanitizeDeviceLabel(value: string | undefined): string {
  if (!value) return '';
  return sanitizeText(value, 40).replace(/[^A-Za-z0-9 _.-]/g, '');
}

export function buildCommitMessage(input: {
  kind: KeepKind;
  component: string;
  request: string;
  style: string;
  device?: string;
}): string {
  const component = sanitizeComponent(input.component);
  const device = sanitizeDeviceLabel(input.device);
  if (input.kind === 'delete') {
    const subject = `refactor(ui): remove ${component} usages`;
    return device ? `${subject}\n\nSwipe-Device: ${device}` : subject;
  }
  const request = sanitizeText(input.request, 200);
  const style = sanitizeText(input.style, 80);
  const tail = request || style || 'update';
  const prefix = `feat(ui): ${component} — `;
  const room = Math.max(10, 100 - prefix.length);
  const subject = `${prefix}${tail.length > room ? `${tail.slice(0, room - 1).trimEnd()}…` : tail}`;
  return device ? `${subject}\n\nSwipe-Device: ${device}` : subject;
}

export function buildPrTitle(input: { component: string; request: string }): string {
  const component = sanitizeComponent(input.component);
  const request = sanitizeText(input.request, 120) || 'changes';
  const prefix = `Swipe: ${component} — `;
  const room = Math.max(10, 80 - prefix.length);
  return `${prefix}${request.length > room ? `${request.slice(0, room - 1).trimEnd()}…` : request}`;
}

export function buildPrBody(input: {
  component: string;
  request: string;
  style: string;
  tokenUsage?: TokenUsage;
  keeps: KeepSummary[];
  device?: string;
}): string {
  const lines: string[] = [
    'Swipe changes from this session.',
    '',
    `Component: ${sanitizeText(input.component, 60)}`,
    `Request: ${sanitizeText(input.request, 300) || '(no request text)'}`,
    `Style: ${sanitizeText(input.style, 80)}`,
  ];
  const device = sanitizeDeviceLabel(input.device);
  if (device) lines.push(`Device: ${device}`);
  if (input.tokenUsage && input.tokenUsage.total > 0) {
    lines.push(`Tokens: ${input.tokenUsage.fromTheme} of ${input.tokenUsage.total} values from your theme`);
  }
  lines.push('', 'Keeps:');
  for (const keep of input.keeps) {
    const files = keep.files.map((file) => `\`${sanitizeText(file, 120)}\``).join(', ');
    const tokens =
      keep.tokenUsage && keep.tokenUsage.total > 0
        ? ` · tokens: ${keep.tokenUsage.fromTheme} of ${keep.tokenUsage.total}`
        : '';
    const keepDevice = sanitizeDeviceLabel(keep.device);
    const by = keepDevice ? ` · device: ${keepDevice}` : '';
    lines.push(
      `- ${sanitizeText(keep.component, 60)} · ${sanitizeText(keep.style, 60)} · ${sanitizeText(keep.request, 200)}${tokens}${by} · files: ${files}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function oneSentence(text: string, fallback: string): string {
  const cleaned = sanitizeText(text, 160);
  return cleaned || fallback;
}

class StepError extends Error {
  readonly stage: 'commit' | 'push' | 'pull request' | 'check';
  constructor(stage: StepError['stage'], message: string) {
    super(message);
    this.stage = stage;
  }
}

function failureSentence(error: unknown): string {
  if (error instanceof StepError) {
    if (error.stage === 'commit') return `Could not commit the change to the session branch: ${oneSentence(error.message, 'git failed')}.`;
    if (error.stage === 'push') return `Could not push the session branch to the remote: ${oneSentence(error.message, 'git push failed')}.`;
    if (error.stage === 'check') return `Could not check the session pull request with gh: ${oneSentence(error.message, 'gh failed')}.`;
    return `Could not update the pull request with gh: ${oneSentence(error.message, 'gh failed')}.`;
  }
  return `Could not update the pull request: ${oneSentence((error as Error)?.message ?? String(error), 'unexpected error')}.`;
}

async function preflight(options: {
  root: string;
  runner?: Runner;
  now?: () => Date;
  randomId?: () => string;
}): Promise<PreflightResult> {
  const runner = options.runner ?? spawnRunner;
  const root = options.root;
  const git = (args: string[], extra: Partial<RunnerOptions> = {}) =>
    runner('git', args, { cwd: root, ...extra });
  const gh = (args: string[], stdin?: string) =>
    runner('gh', args, { cwd: root, ...(stdin !== undefined ? { stdin } : {}) });

  const inside = await git(['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    return { ok: false, reason: 'the app folder is not inside a git repository' };
  }
  const toplevelResult = await git(['rev-parse', '--show-toplevel']);
  if (toplevelResult.code !== 0 || !toplevelResult.stdout.trim()) {
    return { ok: false, reason: 'the app folder is not inside a git repository' };
  }
  const toplevel = toplevelResult.stdout.trim();
  const remotes = (await git(['remote'])).stdout.split(/\s+/).filter(Boolean);
  if (remotes.length === 0) return { ok: false, reason: 'the git repository has no remote' };
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  const branchResult = await git(['symbolic-ref', '--short', '-q', 'HEAD']);
  const baseBranch = branchResult.stdout.trim();
  if (branchResult.code !== 0 || !baseBranch) {
    return { ok: false, reason: 'the git repository has a detached HEAD; check out a branch first' };
  }
  const headResult = await git(['rev-parse', 'HEAD']);
  if (headResult.code !== 0 || !headResult.stdout.trim()) {
    return { ok: false, reason: 'the git repository has no commits yet' };
  }
  const baseCommit = headResult.stdout.trim();
  const ghVersion = await gh(['--version']);
  if (ghVersion.code !== 0) {
    return { ok: false, reason: 'the GitHub CLI (gh) is not installed' };
  }
  const ghAuth = await gh(['auth', 'status']);
  if (ghAuth.code !== 0) {
    return { ok: false, reason: 'the GitHub CLI (gh) is not signed in; run gh auth login' };
  }

  const now = options.now ?? (() => new Date());
  const randomId = options.randomId ?? (() => randomBytes(3).toString('hex'));
  let sessionBranch = branchName(now(), randomId());
  let sessionBase = baseBranch;
  let base = baseCommit;
  let prNumber: number | null = null;
  let prUrl: string | null = null;
  let lastCommit: string | null = null;
  const keeps: KeepSummary[] = [];
  const swipeWritten = new Map<string, Buffer>();

  const repoPath = (relativeFile: string): string => {
    // git prints the top level with symlinks resolved, so the root must match that.
    return relative(toplevel, join(realpathSync(root), relativeFile)).split(sep).join('/');
  };

  const checkClean: PullRequestManager['checkClean'] = async (relativeFiles) => {
    for (const relativeFile of relativeFiles) {
      const written = swipeWritten.get(relativeFile);
      if (written) {
        let onDisk: Buffer;
        try {
          onDisk = await readFile(join(root, relativeFile));
        } catch {
          return { clean: false, file: relativeFile };
        }
        if (!onDisk.equals(written)) return { clean: false, file: relativeFile };
        continue;
      }
      const status = await git([
        '--literal-pathspecs',
        'status',
        '--porcelain=v1',
        '--untracked-files=all',
        '--',
        relativeFile,
      ]);
      if (status.code !== 0) {
        throw new StepError('check', status.stderr || 'git status failed');
      }
      if (status.stdout.trim()) return { clean: false, file: relativeFile };
    }
    return { clean: true };
  };

  const resetSession = async (): Promise<void> => {
    const currentBranch = (await git(['symbolic-ref', '--short', '-q', 'HEAD'])).stdout.trim();
    const currentHead = (await git(['rev-parse', 'HEAD'])).stdout.trim();
    if (currentBranch) sessionBase = currentBranch;
    if (currentHead) base = currentHead;
    const previousBranch = sessionBranch;
    let candidate = branchName(now(), randomId());
    if (candidate === previousBranch) candidate = `${candidate}-2`;
    sessionBranch = candidate;
    prNumber = null;
    prUrl = null;
    lastCommit = null;
    keeps.length = 0;
  };

  const recordKeep: PullRequestManager['recordKeep'] = async (input) => {
    try {
      if (input.files.length === 0) return { ok: false, error: 'No files were written for this keep.' };
      for (const file of input.files) {
        swipeWritten.set(
          file.relativeFile,
          typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content),
        );
      }
      if (prNumber !== null) {
        const view = await gh(['pr', 'view', String(prNumber), '--json', 'state,url']);
        if (view.code !== 0) {
          throw new StepError('check', view.stderr || 'gh pr view failed');
        }
        let state = '';
        try {
          state = String((JSON.parse(view.stdout) as { state?: unknown }).state ?? '');
        } catch {
          throw new StepError('check', 'gh pr view returned unexpected output');
        }
        if (state !== 'OPEN') await resetSession();
      }

      const parent = lastCommit ?? base;
      const dir = await mkdtemp(join(tmpdir(), 'swipe-pr-index-'));
      let tree: string;
      try {
        const env = { GIT_INDEX_FILE: join(dir, 'index') };
        const readTree = await git(['read-tree', parent], { env });
        if (readTree.code !== 0) {
          throw new StepError('commit', readTree.stderr || 'git read-tree failed');
        }
        for (const file of input.files) {
          const blob = await git(['hash-object', '-w', '--stdin'], { stdin: file.content });
          if (blob.code !== 0) throw new StepError('commit', blob.stderr || 'git hash-object failed');
          const sha = blob.stdout.trim();
          const update = await git(
            ['update-index', '--add', '--cacheinfo', `100644,${sha},${repoPath(file.relativeFile)}`],
            { env },
          );
          if (update.code !== 0) {
            throw new StepError('commit', update.stderr || 'git update-index failed');
          }
        }
        const writeTree = await git(['write-tree'], { env });
        if (writeTree.code !== 0) throw new StepError('commit', writeTree.stderr || 'git write-tree failed');
        tree = writeTree.stdout.trim();
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      const message = buildCommitMessage(input);
      const commit = await git(['commit-tree', tree, '-p', parent, '-F', '-'], { stdin: message });
      if (commit.code !== 0) throw new StepError('commit', commit.stderr || 'git commit-tree failed');
      const commitSha = commit.stdout.trim();

      const push = await git(['push', remote, `${commitSha}:refs/heads/${sessionBranch}`]);
      if (push.code !== 0) throw new StepError('push', push.stderr || 'git push failed');
      lastCommit = commitSha;

      const summary: KeepSummary = {
        component: input.component,
        request: input.request,
        style: input.style,
        files: input.files.map((file) => file.relativeFile),
        ...(input.tokenUsage ? { tokenUsage: input.tokenUsage } : {}),
        ...(input.device ? { device: input.device } : {}),
      };
      keeps.push(summary);
      const first = keeps[0];
      const title = buildPrTitle({ component: first.component, request: first.request });
      const body = buildPrBody({
        component: first.component,
        request: first.request,
        style: first.style,
        ...(first.tokenUsage ? { tokenUsage: first.tokenUsage } : {}),
        ...(first.device ? { device: first.device } : {}),
        keeps,
      });

      if (prNumber === null) {
        const create = await gh([
          'pr',
          'create',
          '--base',
          sessionBase,
          '--head',
          sessionBranch,
          '--title',
          title,
          '--body-file',
          '-',
        ], body);
        if (create.code !== 0) {
          throw new StepError('pull request', create.stderr || 'gh pr create failed');
        }
        const match = /https?:\/\/\S+\/pull\/(\d+)/.exec(create.stdout);
        if (!match) throw new StepError('pull request', 'gh pr create did not return a pull request URL');
        prNumber = Number.parseInt(match[1], 10);
        prUrl = match[0];
      } else {
        const edit = await gh([
          'pr',
          'edit',
          String(prNumber),
          '--title',
          title,
          '--body-file',
          '-',
        ], body);
        if (edit.code !== 0) throw new StepError('pull request', edit.stderr || 'gh pr edit failed');
      }
      return {
        ok: true,
        number: prNumber,
        url: prUrl ?? '',
        branch: sessionBranch,
      };
    } catch (error) {
      return { ok: false, error: failureSentence(error) };
    }
  };

  const manager: PullRequestManager = {
    get baseBranch() {
      return sessionBase;
    },
    get branch() {
      return sessionBranch;
    },
    checkClean,
    recordKeep,
  };
  return { ok: true, manager, baseBranch, branch: sessionBranch, remote };
}

export async function preflightPullRequest(options: {
  root: string;
  runner?: Runner;
  now?: () => Date;
  randomId?: () => string;
}): Promise<PreflightResult> {
  return preflight(options);
}
