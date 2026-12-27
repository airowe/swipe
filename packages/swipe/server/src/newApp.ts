import type { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './atomicWrite';
import { generateNewApp } from './newAppGenerate';
import { scaffoldAppFiles, slugifyAppName } from './newAppTemplate';
import { askNexus } from './nexus';
import { spawnRunner, type Runner, type RunnerResult } from './prMode';
import type { AskFn } from './redesign';
import { resolveInsideRoot } from './security';
import { writeProjectFiles } from './writeFilesWithRollback';

// ask is required only for --prompt: it generates the initial app files.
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
      // Planned commands; a dry run prints these instead of running them.
      commands: string[];
      // What a real run did: install ran or was skipped, git committed or why not.
      actions: string[];
      nextSteps: string[];
    }
  | { ok: false; error: string };

const SAFE_SHELL_WORD = /^[A-Za-z0-9_./=:@%+-]+$/;
const LOCKFILE = 'package-lock.json';
const GENERATED_COMMIT_MESSAGE = 'feat: generate initial app';
// One call writes several files, so it gets longer than an in-app redesign.
const NEW_APP_ASK_TIMEOUT_MS = 300_000;
const ASK_MISSING_ERROR =
  'Generating an app from --prompt needs a model. Run it from the command line: npx expo-swipe new <dir> --prompt <text>.';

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

type GitPlan = { message: string; addArgs: string[]; commitArgs: string[] };

function gitPlan(message: string, stagedFiles: readonly string[] | null): GitPlan {
  return {
    message,
    addArgs: stagedFiles === null ? ['add', '-A'] : ['add', '--', ...stagedFiles],
    commitArgs: ['commit', '-q', '-m', message],
  };
}

function manualCommit(plan: GitPlan): string {
  return `${formatCommand('git', plan.addArgs)} && ${formatCommand('git', plan.commitArgs)}`;
}

type GitStepFailure = { step: string; result: RunnerResult };

async function runGitSteps(dir: string, steps: string[][], deps: NewAppDeps): Promise<GitStepFailure | null> {
  for (const args of steps) {
    const result = await deps.run('git', args, { cwd: dir });
    if (result.code !== 0) return { step: args[0], result };
  }
  return null;
}

type CommitOutcome = { committed: boolean; action: string };

async function commitScaffold(dir: string, plan: GitPlan, deps: NewAppDeps): Promise<CommitOutcome> {
  const inside = await deps.run('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir });
  if (inside.code === 0 && inside.stdout.trim() === 'true') {
    return {
      committed: false,
      action: `${dir} is inside an existing git repository, so the scaffold was not committed. Commit it yourself.`,
    };
  }
  const failure = await runGitSteps(dir, [['init', '-q'], plan.addArgs, plan.commitArgs], deps);
  if (failure) {
    return {
      committed: false,
      action: `git ${failure.step} failed: ${failureDetail(failure.result)}. The scaffold was not committed; run: git init && ${manualCommit(plan)}`,
    };
  }
  return { committed: true, action: `Committed the scaffold to a new git repository (${plan.message}).` };
}

async function commitGenerated(dir: string, plan: GitPlan, deps: NewAppDeps): Promise<string> {
  const failure = await runGitSteps(dir, [plan.addArgs, plan.commitArgs], deps);
  if (failure) {
    return `git ${failure.step} failed: ${failureDetail(failure.result)}. The generated files were not committed; run: ${manualCommit(plan)}`;
  }
  return `Committed the generated files (${plan.message}).`;
}

function plannedCommands(options: {
  install: boolean;
  prompt: string | undefined;
  scaffoldGit: GitPlan;
  stageByPath: boolean;
}): string[] {
  const generatedAdd = options.stageByPath ? 'git add -- <generated files>' : 'git add -A';
  return [
    ...(options.install ? ['npm install'] : []),
    'git init -q',
    formatCommand('git', options.scaffoldGit.addArgs),
    formatCommand('git', options.scaffoldGit.commitArgs),
    ...(options.prompt === undefined
      ? []
      : [
          `ask the model to generate the app from: ${JSON.stringify(options.prompt)}`,
          generatedAdd,
          formatCommand('git', gitPlan(GENERATED_COMMIT_MESSAGE, null).commitArgs),
        ]),
  ];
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
  const { dir, name, prompt, deps } = options;
  const ask = deps.ask;
  if (prompt !== undefined && ask === undefined) return { ok: false, error: ASK_MISSING_ERROR };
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
  const scaffoldMessage = `chore: scaffold ${name}`;
  const commands = plannedCommands({
    install: options.install,
    prompt,
    scaffoldGit: gitPlan(scaffoldMessage, stagePaths),
    stageByPath: !target.empty,
  });

  if (options.dryRun) {
    return {
      ok: true,
      dryRun: true,
      files: paths,
      generated: [],
      installed: false,
      commands,
      actions: [],
      nextSteps: nextSteps(dir, options.install),
    };
  }

  const writeError = await writeScaffold(dir, files, deps);
  if (writeError) return { ok: false, error: writeError };

  const commit = () => {
    const staged =
      stagePaths !== null && deps.exists(join(dir, LOCKFILE)) ? [...stagePaths, LOCKFILE] : stagePaths;
    return commitScaffold(dir, gitPlan(scaffoldMessage, staged), deps);
  };

  const actions: string[] = [];
  if (options.install) {
    deps.log?.('Installing dependencies with npm install (this can take a minute)...');
    const install = await deps.run('npm', ['install'], { cwd: dir });
    if (install.code !== 0) {
      // The retry below finishes the app, so commit now: Keep needs a repository to show a diff.
      const { committed, action } = await commit();
      return {
        ok: false,
        error: `npm install failed (exit ${install.code}): ${failureDetail(install)}. The scaffold is in ${dir}; run: cd ${shellQuote(dir)} && npm install${committed ? '' : `. ${action}`}`,
      };
    }
    actions.push('Ran npm install.');
  } else {
    actions.push('Skipped npm install (--no-install).');
  }

  const scaffoldCommit = await commit();
  actions.push(scaffoldCommit.action);

  let generated: string[] = [];
  if (prompt !== undefined && ask !== undefined) {
    deps.log?.('Generating the app (this can take a few minutes)...');
    const generation = await generateNewApp({ dir, name, prompt, deps, ask });
    if (!generation.ok) {
      return {
        ok: false,
        error: `Could not generate the app: ${generation.reason.replace(/\.+$/, '')}. The scaffold in ${dir} is intact; to try again, run npx expo-swipe new with --prompt in a new folder.`,
      };
    }
    generated = generation.files;
    actions.push(
      scaffoldCommit.committed
        ? await commitGenerated(dir, gitPlan(GENERATED_COMMIT_MESSAGE, target.empty ? null : generated), deps)
        : 'The generated files were not committed because the scaffold was not committed. Commit them yourself.',
    );
  }

  return {
    ok: true,
    dryRun: false,
    files: [...new Set([...paths, ...generated])],
    generated,
    installed: options.install,
    commands,
    actions,
    nextSteps: nextSteps(dir, options.install),
  };
}

export function createNewAppAsk(dir: string, model: string, spawnFn?: typeof spawn): AskFn {
  return (prompt) =>
    askNexus(prompt, { cwd: dir, model, timeoutMs: NEW_APP_ASK_TIMEOUT_MS, ...(spawnFn ? { spawnFn } : {}) });
}

export function isDirectory(path: string): boolean {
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
