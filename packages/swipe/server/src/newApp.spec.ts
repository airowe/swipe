import { describe, expect, it } from 'bun:test';
import { posix } from 'node:path';
import { createNewApp, type NewAppDeps } from './newApp';
import { scaffoldAppFiles } from './newAppTemplate';
import type { RunnerOptions, RunnerResult } from './prMode';

const DIR = '/work/my-app';
const NAME = 'my-app';
const SWIPE_VERSION = '0.6.2';
const SCAFFOLD = scaffoldAppFiles({ name: NAME, slug: 'my-app', swipeVersion: SWIPE_VERSION });
const SCAFFOLD_PATHS = SCAFFOLD.map((file) => file.relativeFile);
const OK: RunnerResult = { code: 0, stdout: '', stderr: '' };
const NOT_A_REPO: RunnerResult = { code: 128, stdout: '', stderr: 'fatal: not a git repository' };

type Call = { cmd: string; args: string[]; cwd: string | undefined };
type RunHandler = (cmd: string, args: string[]) => RunnerResult;

const defaultRun: RunHandler = (cmd, args) => (cmd === 'git' && args[0] === 'rev-parse' ? NOT_A_REPO : OK);

function fakeDeps(options: { files?: Record<string, string>; dirs?: string[]; run?: RunHandler } = {}) {
  const files: Record<string, string> = { ...options.files };
  const dirs = new Set<string>(['/', '/work', ...(options.dirs ?? [])]);
  const calls: Call[] = [];
  const writes: string[] = [];
  const mkdirs: string[] = [];
  const removes: string[] = [];
  const handler = options.run ?? defaultRun;
  const deps: NewAppDeps = {
    exists: (path) => path in files || dirs.has(path),
    listDir: (path) => {
      if (!dirs.has(path)) return null;
      const prefix = path.endsWith('/') ? path : `${path}/`;
      const names = new Set<string>();
      for (const entry of [...Object.keys(files), ...dirs]) {
        if (entry.startsWith(prefix) && entry !== path) names.add(entry.slice(prefix.length).split('/')[0]);
      }
      return [...names];
    },
    mkdir: (path) => {
      mkdirs.push(path);
      let current = path;
      while (current !== '/' && !dirs.has(current)) {
        dirs.add(current);
        current = posix.dirname(current);
      }
    },
    writeFile: (path, content) => {
      writes.push(path);
      files[path] = content;
    },
    removeFile: (path) => {
      removes.push(path);
      delete files[path];
    },
    readFile: (path) => files[path] ?? null,
    run: async (cmd: string, args: string[], runOptions?: RunnerOptions) => {
      calls.push({ cmd, args, cwd: runOptions?.cwd });
      return handler(cmd, args);
    },
    env: {},
  };
  return { deps, files, calls, writes, mkdirs, removes };
}

function create(
  deps: NewAppDeps,
  overrides: Partial<Parameters<typeof createNewApp>[0]> = {},
): ReturnType<typeof createNewApp> {
  return createNewApp({
    dir: DIR,
    name: NAME,
    install: true,
    dryRun: false,
    force: false,
    swipeVersion: SWIPE_VERSION,
    deps,
    ...overrides,
  });
}

function scaffoldOnDisk(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(SCAFFOLD_PATHS.map((path) => [path, files[`${DIR}/${path}`]]));
}

const EXPECTED_SCAFFOLD = Object.fromEntries(SCAFFOLD.map((file) => [file.relativeFile, file.source]));

describe('createNewApp target directory', () => {
  it('refuses a non-empty target directory without --force and writes nothing', async () => {
    const f = fakeDeps({ files: { [`${DIR}/README.md`]: 'mine' }, dirs: [DIR] });
    const result = await create(f.deps);
    expect(result).toEqual({
      ok: false,
      error: `${DIR} is not empty. Choose a new folder, or pass --force to write the scaffold files into it (other files are kept).`,
    });
    expect(f.writes).toEqual([]);
    expect(f.mkdirs).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it('refuses a target path that is a file', async () => {
    const f = fakeDeps({ files: { [DIR]: 'not a folder' } });
    const result = await create(f.deps, { force: true });
    expect(result).toEqual({ ok: false, error: `${DIR} exists and is not a folder.` });
    expect(f.writes).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it('writes into an existing empty directory without --force', async () => {
    const f = fakeDeps({ dirs: [DIR] });
    const result = await create(f.deps);
    expect(result.ok).toBe(true);
    expect(scaffoldOnDisk(f.files)).toEqual(EXPECTED_SCAFFOLD);
  });

  it('with --force overwrites only scaffold paths, keeps other files and commits only the scaffold', async () => {
    const f = fakeDeps({
      files: {
        [`${DIR}/README.md`]: 'mine',
        [`${DIR}/.env`]: 'SECRET=1',
        [`${DIR}/app/index.tsx`]: 'old',
      },
      dirs: [DIR, `${DIR}/app`],
    });
    const result = await create(f.deps, { force: true });
    expect(result.ok).toBe(true);
    expect(f.files[`${DIR}/README.md`]).toBe('mine');
    expect(f.files[`${DIR}/.env`]).toBe('SECRET=1');
    expect(scaffoldOnDisk(f.files)).toEqual(EXPECTED_SCAFFOLD);
    const add = f.calls.find((call) => call.cmd === 'git' && call.args[0] === 'add');
    expect(add?.args).toEqual(['add', '--', ...SCAFFOLD_PATHS]);
  });

  it('with --force also stages package-lock.json when npm install created it', async () => {
    const f = fakeDeps({ files: { [`${DIR}/README.md`]: 'mine' }, dirs: [DIR] });
    f.deps.run = async (cmd, args, runOptions) => {
      f.calls.push({ cmd, args, cwd: runOptions?.cwd });
      if (cmd === 'npm') f.files[`${DIR}/package-lock.json`] = '{}';
      return defaultRun(cmd, args);
    };
    await create(f.deps, { force: true });
    const add = f.calls.find((call) => call.cmd === 'git' && call.args[0] === 'add');
    expect(add?.args).toEqual(['add', '--', ...SCAFFOLD_PATHS, 'package-lock.json']);
  });

  it.each(['123', '---', ''])('rejects an app name %p with no leading letter and writes nothing', async (name) => {
    const f = fakeDeps();
    const result = await create(f.deps, { name });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('start with a letter');
    expect(f.writes).toEqual([]);
    expect(f.calls).toEqual([]);
  });
});

describe('createNewApp dry run', () => {
  it('reports planned files and commands without writing or running anything', async () => {
    const f = fakeDeps();
    const result = await create(f.deps, { dryRun: true });
    expect(result).toEqual({
      ok: true,
      dryRun: true,
      files: SCAFFOLD_PATHS,
      generated: [],
      installed: false,
      commands: ['npm install', 'git init -q', 'git add -A', "git commit -q -m 'chore: scaffold my-app'"],
      notes: [],
      nextSteps: [`cd ${DIR}`, 'npx expo start --ios', 'npx expo-swipe (in a second terminal)'],
    });
    expect(f.writes).toEqual([]);
    expect(f.mkdirs).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it('omits npm install from the plan with --no-install', async () => {
    const f = fakeDeps();
    const result = await create(f.deps, { dryRun: true, install: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.commands).not.toContain('npm install');
    expect(result.nextSteps).toContain('npm install');
  });

  it('still refuses a non-empty directory so the dry run matches a real run', async () => {
    const f = fakeDeps({ files: { [`${DIR}/README.md`]: 'mine' }, dirs: [DIR] });
    const result = await create(f.deps, { dryRun: true });
    expect(result.ok).toBe(false);
  });
});

describe('createNewApp scaffold, install and git', () => {
  it('writes the scaffold files and runs npm install when install is enabled', async () => {
    const f = fakeDeps();
    const result = await create(f.deps);
    expect(result).toEqual({
      ok: true,
      dryRun: false,
      files: SCAFFOLD_PATHS,
      generated: [],
      installed: true,
      commands: ['npm install', 'git init -q', 'git add -A', "git commit -q -m 'chore: scaffold my-app'"],
      notes: [],
      nextSteps: [`cd ${DIR}`, 'npx expo start --ios', 'npx expo-swipe (in a second terminal)'],
    });
    expect(scaffoldOnDisk(f.files)).toEqual(EXPECTED_SCAFFOLD);
    expect(f.calls[0]).toEqual({ cmd: 'npm', args: ['install'], cwd: DIR });
  });

  it('reports progress only once npm install is about to run', async () => {
    const f = fakeDeps();
    const lines: string[] = [];
    f.deps.log = (line) => lines.push(`${line} [after ${f.writes.length} writes, ${f.calls.length} runs]`);
    await create(f.deps);
    expect(lines).toEqual([
      `Installing dependencies with npm install (this can take a minute)... [after ${SCAFFOLD_PATHS.length} writes, 0 runs]`,
    ]);
  });

  it('reports no progress when it refuses early or skips install', async () => {
    const lines: string[] = [];
    const refused = fakeDeps({ files: { [`${DIR}/README.md`]: 'mine' }, dirs: [DIR] });
    refused.deps.log = (line) => lines.push(line);
    await create(refused.deps);
    const noInstall = fakeDeps();
    noInstall.deps.log = (line) => lines.push(line);
    await create(noInstall.deps, { install: false });
    expect(lines).toEqual([]);
  });

  it('creates the target directory and nested folders before writing', async () => {
    const f = fakeDeps();
    await create(f.deps);
    expect(f.mkdirs[0]).toBe(DIR);
    expect(f.mkdirs).toContain(`${DIR}/app`);
    expect(f.mkdirs).toContain(`${DIR}/src`);
  });

  it('skips npm install with --no-install and prints the install command in next steps', async () => {
    const f = fakeDeps();
    const result = await create(f.deps, { install: false });
    if (!result.ok) throw new Error(result.error);
    expect(f.calls.some((call) => call.cmd === 'npm')).toBe(false);
    expect(result.installed).toBe(false);
    expect(result.nextSteps).toEqual([
      `cd ${DIR}`,
      'npm install',
      'npx expo start --ios',
      'npx expo-swipe (in a second terminal)',
    ]);
  });

  it('returns an error when npm install fails, leaving the scaffold in place', async () => {
    const f = fakeDeps({
      run: (cmd, args) =>
        cmd === 'npm' ? { code: 1, stdout: '', stderr: 'npm ERR! network\nnpm ERR! ETIMEDOUT\n' } : defaultRun(cmd, args),
    });
    const result = await create(f.deps);
    expect(result).toEqual({
      ok: false,
      error: `npm install failed (exit 1): npm ERR! ETIMEDOUT. The scaffold is in ${DIR}; run: cd ${DIR} && npm install`,
    });
    expect(scaffoldOnDisk(f.files)).toEqual(EXPECTED_SCAFFOLD);
    expect(f.calls.map((call) => call.cmd)).toEqual(['npm']);
  });

  it('initializes git and commits the scaffold when git succeeds', async () => {
    const f = fakeDeps();
    const result = await create(f.deps, { install: false });
    if (!result.ok) throw new Error(result.error);
    expect(f.calls).toEqual([
      { cmd: 'git', args: ['rev-parse', '--is-inside-work-tree'], cwd: DIR },
      { cmd: 'git', args: ['init', '-q'], cwd: DIR },
      { cmd: 'git', args: ['add', '-A'], cwd: DIR },
      { cmd: 'git', args: ['commit', '-q', '-m', 'chore: scaffold my-app'], cwd: DIR },
    ]);
    expect(result.notes).toEqual([]);
  });

  it('does not init or commit when the target is already inside a git repository', async () => {
    const f = fakeDeps({
      run: (cmd, args) => (cmd === 'git' && args[0] === 'rev-parse' ? { code: 0, stdout: 'true\n', stderr: '' } : OK),
    });
    const result = await create(f.deps, { install: false });
    if (!result.ok) throw new Error(result.error);
    expect(f.calls.map((call) => call.args[0])).toEqual(['rev-parse']);
    expect(result.notes).toEqual([
      `${DIR} is inside an existing git repository, so the scaffold was not committed. Commit it yourself.`,
    ]);
  });

  it.each([
    ['init', 'git init failed'],
    ['add', 'git add failed'],
    ['commit', 'git commit failed'],
  ])('keeps the scaffold and notes the manual commit when git %s fails', async (step, message) => {
    const f = fakeDeps({
      run: (cmd, args) =>
        cmd === 'git' && args[0] === step
          ? { code: 1, stdout: '', stderr: 'Please tell me who you are.\n' }
          : defaultRun(cmd, args),
    });
    const result = await create(f.deps, { install: false });
    if (!result.ok) throw new Error(result.error);
    expect(scaffoldOnDisk(f.files)).toEqual(EXPECTED_SCAFFOLD);
    expect(result.notes).toEqual([
      `${message}: Please tell me who you are. The scaffold was not committed; run: git init && git add -A && git commit -q -m 'chore: scaffold my-app'`,
    ]);
    const steps = f.calls.map((call) => call.args[0]);
    expect(steps).toEqual(['rev-parse', ...['init', 'add', 'commit'].slice(0, ['init', 'add', 'commit'].indexOf(step) + 1)]);
  });

  it('returns an error naming the file when a write fails', async () => {
    const f = fakeDeps();
    f.deps.writeFile = (path) => {
      if (path.endsWith('/app/_layout.tsx')) throw new Error('EACCES: permission denied');
    };
    const result = await create(f.deps);
    expect(result).toEqual({ ok: false, error: 'Could not write app/_layout.tsx: EACCES: permission denied' });
    expect(f.calls).toEqual([]);
  });

  it('rolls back the scaffold when a later write fails: new files removed, overwritten files restored', async () => {
    const f = fakeDeps({
      files: { [`${DIR}/README.md`]: 'mine', [`${DIR}/app/index.tsx`]: 'old index' },
      dirs: [DIR, `${DIR}/app`],
    });
    const write = f.deps.writeFile;
    f.deps.writeFile = (path, content) => {
      if (path.endsWith('/src/theme.ts')) throw new Error('ENOSPC: no space left on device');
      return write(path, content);
    };
    const result = await create(f.deps, { force: true });
    expect(result).toEqual({ ok: false, error: 'Could not write src/theme.ts: ENOSPC: no space left on device' });
    expect(f.files).toEqual({ [`${DIR}/README.md`]: 'mine', [`${DIR}/app/index.tsx`]: 'old index' });
    expect(f.removes).not.toContain(`${DIR}/app/index.tsx`);
    expect(f.calls).toEqual([]);
  });

  it('names the files it could not undo when rollback also fails', async () => {
    const f = fakeDeps();
    const write = f.deps.writeFile;
    f.deps.writeFile = (path, content) => {
      if (path.endsWith('/app/_layout.tsx')) throw new Error('EACCES: permission denied');
      return write(path, content);
    };
    f.deps.removeFile = (path) => {
      if (path.endsWith('/app.json')) throw new Error('EBUSY');
      delete f.files[path];
    };
    const result = await create(f.deps);
    expect(result).toEqual({
      ok: false,
      error: `Could not write app/_layout.tsx: EACCES: permission denied. Could not undo: ${DIR}/app.json: EBUSY`,
    });
  });

  it('awaits asynchronous writes before installing', async () => {
    const f = fakeDeps();
    const order: string[] = [];
    f.deps.writeFile = async (path) => {
      await Promise.resolve();
      order.push(`write ${posix.basename(path)}`);
    };
    const run = f.deps.run;
    f.deps.run = async (cmd, args, runOptions) => {
      order.push(cmd);
      return run(cmd, args, runOptions);
    };
    await create(f.deps);
    expect(order.indexOf('npm')).toBe(SCAFFOLD_PATHS.length);
  });

  it('quotes a target directory with spaces in next steps', async () => {
    const dir = "/work/Jo's App";
    const f = fakeDeps();
    const result = await create(f.deps, { dir, name: "Jo's App", install: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.nextSteps[0]).toBe(`cd '/work/Jo'\\''s App'`);
  });
});

describe('createNewApp prompt', () => {
  it('refuses a prompt before writing anything until generation is available', async () => {
    const f = fakeDeps();
    const result = await create(f.deps, { prompt: 'a habit tracker' });
    expect(result).toEqual({
      ok: false,
      error: 'Generating an app from --prompt is not available yet. Run npx expo-swipe new without --prompt.',
    });
    expect(f.writes).toEqual([]);
    expect(f.calls).toEqual([]);
  });
});
