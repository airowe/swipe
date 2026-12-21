import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './atomicWrite';
import { scaffoldAppFiles, slugifyAppName } from './newAppTemplate';
import { spawnRunner, type Runner, type RunnerResult } from './prMode';
import type { AskFn } from './redesign';
import { resolveInsideRoot } from './security';
import { writeProjectFiles } from './writeFilesWithRollback';

export type NewAppDeps = {
  exists: (path: string) => boolean;
  listDir: (path: string) => string[] | null;
  mkdir: (path: string) => void;
  writeFile: (path: string, content: string) => void | Promise<void>;
  removeFile: (path: string) => void | Promise<void>;
  run: Runner;
  ask?: AskFn;
  // Returns null only when the file does not exist; throws when it exists but cannot be read.
  readFile: (path: string) => string | null;
  env: NodeJS.ProcessEnv;
  resolveTarget?: (root: string, relativeFile: string) => Promise<string | null>;
  log?: (line: string) => void;
};

export type CreateNewAppOptions = {
  dir: string;
  name: string;
  prompt?: string;
  install: boolean;
  dryRun: boolean;
  force: boolean;
  swipeVersion: string;
  deps: NewAppDeps;
};

export type CreateNewAppResult =
  | {
      ok: true;
      dryRun: boolean;
      files: string[];
      generated: string[];
      installed: boolean;
      commands: string[];
      notes: string[];
      nextSteps: string[];
    }
  | { ok: false; error: string };

const SAFE_SHELL_WORD = /^[A-Za-z0-9_./=:@%+-]+$/;
const LOCKFILE = 'package-lock.json';

export function shellQuote(value: string): string {
  return SAFE_SHELL_WORD.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

function lastLine(text: string): string {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? '';
}

function formatCommand(cmd: string, args: readonly string[]): string {
  return [cmd, ...args].map(shellQuote).join(' ');
}

function failureDetail(result: RunnerResult): string {
  const detail = lastLine(result.stderr) || lastLine(result.stdout) || `exit ${result.code}`;
  return detail.replace(/\.+$/, '');
}

type TargetState = { ok: true; empty: boolean } | { ok: false; error: string };

function inspectTarget(dir: string, force: boolean, deps: NewAppDeps): TargetState {
  if (!deps.exists(dir)) return { ok: true, empty: true };
  const entries = deps.listDir(dir);
  if (entries === null) return { ok: false, error: `${dir} exists and is not a folder.` };
  if (entries.length === 0) return { ok: true, empty: true };
  if (!force) {
    return {
      ok: false,
      error: `${dir} is not empty. Choose a new folder, or pass --force to write the scaffold files into it (other files are kept).`,
    };
  }
  return { ok: true, empty: false };
}

async function writeScaffold(
  dir: string,
  files: ReadonlyArray<{ relativeFile: string; source: string }>,
  deps: NewAppDeps,
): Promise<string | null> {
  try {
    deps.mkdir(dir);
  } catch (error) {
    return `Could not create ${dir}: ${(error as Error).message}`;
  }
  const failure = await writeProjectFiles(dir, files, deps);
  if (failure === null) return null;
  if (failure.kind === 'outside') return `Refusing to write ${failure.relativeFile}: it resolves outside ${dir}.`;
  return `Could not write ${failure.relativeFile}: ${failure.error}`;
}

type GitPlan = { addArgs: string[]; commitArgs: string[] };

function gitPlan(name: string, stagedFiles: readonly string[] | null): GitPlan {
  return {
    addArgs: stagedFiles === null ? ['add', '-A'] : ['add', '--', ...stagedFiles],
    commitArgs: ['commit', '-q', '-m', `chore: scaffold ${name}`],
  };
}

async function commitScaffold(dir: string, plan: GitPlan, deps: NewAppDeps): Promise<string | null> {
  const inside = await deps.run('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir });
  if (inside.code === 0 && inside.stdout.trim() === 'true') {
    return `${dir} is inside an existing git repository, so the scaffold was not committed. Commit it yourself.`;
  }
  const manual = `git init && ${formatCommand('git', plan.addArgs)} && ${formatCommand('git', plan.commitArgs)}`;
  for (const args of [['init', '-q'], plan.addArgs, plan.commitArgs]) {
    const result = await deps.run('git', args, { cwd: dir });
    if (result.code !== 0) {
      return `git ${args[0]} failed: ${failureDetail(result)}. The scaffold was not committed; run: ${manual}`;
    }
  }
  return null;
}

function nextSteps(dir: string, installed: boolean): string[] {
  return [
    `cd ${shellQuote(dir)}`,
    ...(installed ? [] : ['npm install']),
    'npx expo start --ios',
    'npx expo-swipe (in a second terminal)',
  ];
}

export async function createNewApp(options: CreateNewAppOptions): Promise<CreateNewAppResult> {
  const { dir, name, deps } = options;
  if (options.prompt !== undefined) {
    return {
      ok: false,
      error: 'Generating an app from --prompt is not available yet. Run npx expo-swipe new without --prompt.',
    };
  }
  const slug = slugifyAppName(name);
  if (slug === null) {
    return {
      ok: false,
      error: `Cannot use "${name}" as an app name: the folder name must start with a letter.`,
    };
  }
  const target = inspectTarget(dir, options.force, deps);
  if (!target.ok) return target;

  const files = scaffoldAppFiles({ name, slug, swipeVersion: options.swipeVersion });
  const paths = files.map((file) => file.relativeFile);
  const stagePaths = target.empty ? null : paths;
  const plannedGit = gitPlan(name, stagePaths);
  const plannedCommands = [
    ...(options.install ? ['npm install'] : []),
    'git init -q',
    formatCommand('git', plannedGit.addArgs),
    formatCommand('git', plannedGit.commitArgs),
  ];

  if (options.dryRun) {
    return {
      ok: true,
      dryRun: true,
      files: paths,
      generated: [],
      installed: false,
      commands: plannedCommands,
      notes: [],
      nextSteps: nextSteps(dir, options.install),
    };
  }

  const writeError = await writeScaffold(dir, files, deps);
  if (writeError) return { ok: false, error: writeError };

  if (options.install) {
    deps.log?.('Installing dependencies with npm install (this can take a minute)...');
    const install = await deps.run('npm', ['install'], { cwd: dir });
    if (install.code !== 0) {
      return {
        ok: false,
        error: `npm install failed (exit ${install.code}): ${failureDetail(install)}. The scaffold is in ${dir}; run: cd ${shellQuote(dir)} && npm install`,
      };
    }
  }

  const staged =
    stagePaths !== null && deps.exists(join(dir, LOCKFILE)) ? [...stagePaths, LOCKFILE] : stagePaths;
  const gitNote = await commitScaffold(dir, gitPlan(name, staged), deps);

  return {
    ok: true,
    dryRun: false,
    files: paths,
    generated: [],
    installed: options.install,
    commands: plannedCommands,
    notes: gitNote ? [gitNote] : [],
    nextSteps: nextSteps(dir, options.install),
  };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function createNodeNewAppDeps(): NewAppDeps {
  return {
    exists: (path) => existsSync(path),
    listDir: (path) => (isDirectory(path) ? readdirSync(path) : null),
    mkdir: (path) => {
      mkdirSync(path, { recursive: true });
    },
    writeFile: (path, content) => writeFileAtomic(path, content),
    run: spawnRunner,
    removeFile: (path) => {
      rmSync(path, { force: true });
    },
    readFile: (path) => {
      try {
        return readFileSync(path, 'utf8');
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw error;
      }
    },
    env: process.env,
    resolveTarget: resolveInsideRoot,
  };
}
