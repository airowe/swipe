import { describe, expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import { posix } from 'node:path';
import { PassThrough } from 'node:stream';
import { createNewApp, createNewAppAsk, type NewAppDeps } from './newApp';
import { nexusArgs } from './nexus';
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
const RAN_INSTALL = 'Ran npm install.';
const SKIPPED_INSTALL = 'Skipped npm install (--no-install).';
const COMMITTED_SCAFFOLD = 'Committed the scaffold to a new git repository (chore: scaffold my-app).';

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
      actions: [],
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
      actions: [RAN_INSTALL, COMMITTED_SCAFFOLD],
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
    expect(result.actions).toEqual([SKIPPED_INSTALL, COMMITTED_SCAFFOLD]);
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
  });

  it('still commits the scaffold when npm install fails, so the printed retry leaves a repository', async () => {
    const f = fakeDeps({
      run: (cmd, args) => (cmd === 'npm' ? { code: 1, stdout: '', stderr: 'npm ERR! network\n' } : defaultRun(cmd, args)),
    });
    await create(f.deps);
    expect(f.calls.map(({ cmd, args }) => [cmd, args[0]].join(' '))).toEqual([
      'npm install',
      'git rev-parse',
      'git init',
      'git add',
      'git commit',
    ]);
  });

  it('says the scaffold was not committed when npm install and git both fail', async () => {
    const f = fakeDeps({
      run: (cmd, args) =>
        cmd === 'npm' || args[0] !== 'rev-parse' ? { code: 1, stdout: '', stderr: `${cmd} broke\n` } : defaultRun(cmd, args),
    });
    const result = await create(f.deps);
    if (result.ok) throw new Error('expected a failure');
    expect(result.error).toContain(`npm install failed (exit 1): npm broke. The scaffold is in ${DIR}; run: cd ${DIR} && npm install`);
    expect(result.error).toContain('git init failed: git broke. The scaffold was not committed; run: git init &&');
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
    expect(result.actions).toEqual([SKIPPED_INSTALL, COMMITTED_SCAFFOLD]);
  });

  it('does not init or commit when the target is already inside a git repository', async () => {
    const f = fakeDeps({
      run: (cmd, args) => (cmd === 'git' && args[0] === 'rev-parse' ? { code: 0, stdout: 'true\n', stderr: '' } : OK),
    });
    const result = await create(f.deps, { install: false });
    if (!result.ok) throw new Error(result.error);
    expect(f.calls.map((call) => call.args[0])).toEqual(['rev-parse']);
    expect(result.actions).toEqual([
      SKIPPED_INSTALL,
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
    expect(result.actions).toEqual([
      SKIPPED_INSTALL,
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
  const PROMPT = 'a habit tracker with today and stats screens';
  const INDEX_SOURCE = [
    "import { View, Text } from 'react-native';",
    'export default function HomeScreen() { return <View><Text>Hi</Text></View>; }',
  ].join('\n');
  const STAT_SOURCE = [
    "import { Text } from 'react-native';",
    'export function Stat({ label }: { label: string }) { return <Text>{label}</Text>; }',
  ].join('\n');
  const block = (path: string, source: string) => ['```tsx', `// file: ${path}`, source, '```'].join('\n');
  const VALID_REPLY = [block('app/index.tsx', INDEX_SOURCE), block('src/components/Stat.tsx', STAT_SOURCE)].join('\n');
  const GENERATED = ['app/index.tsx', 'src/components/Stat.tsx'];
  const SCAFFOLD_COMMIT = ['commit', '-q', '-m', 'chore: scaffold my-app'];
  const GENERATED_COMMIT = ['commit', '-q', '-m', 'feat: generate initial app'];
  const COMMITTED_GENERATED = 'Committed the generated files (feat: generate initial app).';

  function withAsk(f: ReturnType<typeof fakeDeps>, reply: string | Error = VALID_REPLY) {
    const asks: Array<{ prompt: string; direction: string }> = [];
    f.deps.ask = async (prompt, direction) => {
      asks.push({ prompt, direction });
      if (reply instanceof Error) throw reply;
      return reply;
    };
    return asks;
  }

  const gitSteps = (f: ReturnType<typeof fakeDeps>) =>
    f.calls.filter((call) => call.cmd === 'git').map((call) => call.args);

  it('generates and commits initial files when --prompt is given', async () => {
    const f = fakeDeps();
    const asks = withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT });
    expect(result).toEqual({
      ok: true,
      dryRun: false,
      files: [...SCAFFOLD_PATHS, 'src/components/Stat.tsx'],
      generated: GENERATED,
      installed: true,
      commands: [
        'npm install',
        'git init -q',
        'git add -A',
        "git commit -q -m 'chore: scaffold my-app'",
        `ask the model to generate the app from: "${PROMPT}"`,
        'git add -A',
        "git commit -q -m 'feat: generate initial app'",
      ],
      actions: [RAN_INSTALL, COMMITTED_SCAFFOLD, COMMITTED_GENERATED],
      nextSteps: [`cd ${DIR}`, 'npx expo start --ios', 'npx expo-swipe (in a second terminal)'],
    });
    expect(asks).toHaveLength(1);
    expect(asks[0].direction).toBe('new-app');
    expect(asks[0].prompt).toContain(PROMPT);
    expect(f.files[`${DIR}/app/index.tsx`]).toBe(INDEX_SOURCE);
    expect(f.files[`${DIR}/src/components/Stat.tsx`]).toBe(STAT_SOURCE);
    expect(f.calls.map((call) => [call.cmd, ...call.args])).toEqual([
      ['npm', 'install'],
      ['git', 'rev-parse', '--is-inside-work-tree'],
      ['git', 'init', '-q'],
      ['git', 'add', '-A'],
      ['git', ...SCAFFOLD_COMMIT],
      ['git', 'add', '-A'],
      ['git', ...GENERATED_COMMIT],
    ]);
    expect(f.calls.every((call) => call.cwd === DIR)).toBe(true);
  });

  it('asks only after the scaffold is written, installed and committed', async () => {
    const f = fakeDeps();
    let callsBeforeAsk = -1;
    let scaffoldBeforeAsk: Record<string, string> = {};
    f.deps.ask = async () => {
      callsBeforeAsk = f.calls.length;
      scaffoldBeforeAsk = scaffoldOnDisk(f.files);
      return VALID_REPLY;
    };
    await create(f.deps, { prompt: PROMPT });
    expect(callsBeforeAsk).toBe(5);
    expect(scaffoldBeforeAsk).toEqual(EXPECTED_SCAFFOLD);
  });

  it('reports generation progress before asking the model', async () => {
    const f = fakeDeps();
    withAsk(f);
    const lines: string[] = [];
    f.deps.log = (line) => lines.push(line);
    await create(f.deps, { prompt: PROMPT, install: false });
    expect(lines).toEqual(['Generating the app (this can take a few minutes)...']);
  });

  it('still generates with --no-install, validating imports against package.json', async () => {
    const f = fakeDeps();
    withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT, install: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.generated).toEqual(GENERATED);
    expect(result.actions).toEqual([SKIPPED_INSTALL, COMMITTED_SCAFFOLD, COMMITTED_GENERATED]);
    expect(f.calls.some((call) => call.cmd === 'npm')).toBe(false);
  });

  it.each([
    [
      'a protected file',
      block('package.json', '{}'),
      'package.json: is part of the scaffold and cannot be changed',
      2,
    ],
    ['a model error', new Error('claude timed out after 240000ms'), 'claude timed out after 240000ms', 1],
  ])('returns an error and keeps the scaffold when generation fails on %s', async (_label, reply, reason, askCount) => {
    const f = fakeDeps();
    const asks = withAsk(f, reply);
    const result = await create(f.deps, { prompt: PROMPT });
    expect(asks).toHaveLength(askCount);
    expect(result).toEqual({
      ok: false,
      error: `Could not generate the app: ${reason}. The scaffold in ${DIR} is intact; to try again, run npx expo-swipe new with --prompt in a new folder.`,
    });
    expect(scaffoldOnDisk(f.files)).toEqual(EXPECTED_SCAFFOLD);
    expect(f.files[`${DIR}/src/components/Stat.tsx`]).toBeUndefined();
    expect(gitSteps(f).at(-1)).toEqual(SCAFFOLD_COMMIT);
  });

  it('dry run with --prompt does not call ask or write files', async () => {
    const f = fakeDeps();
    const asks = withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT, dryRun: true });
    if (!result.ok) throw new Error(result.error);
    expect(result.commands).toEqual([
      'npm install',
      'git init -q',
      'git add -A',
      "git commit -q -m 'chore: scaffold my-app'",
      `ask the model to generate the app from: "${PROMPT}"`,
      'git add -A',
      "git commit -q -m 'feat: generate initial app'",
    ]);
    expect(result.generated).toEqual([]);
    expect(result.actions).toEqual([]);
    expect(asks).toEqual([]);
    expect(f.writes).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it.each([false, true])('refuses a prompt without an ask function before writing anything (dry run %p)', async (dryRun) => {
    const f = fakeDeps();
    const result = await create(f.deps, { prompt: PROMPT, dryRun });
    expect(result).toEqual({
      ok: false,
      error: 'Generating an app from --prompt needs a model. Run it from the command line: npx expo-swipe new <dir> --prompt <text>.',
    });
    expect(f.writes).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it('with --force commits only the generated paths, never unrelated files', async () => {
    const f = fakeDeps({ files: { [`${DIR}/.env`]: 'SECRET=1' }, dirs: [DIR] });
    withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT, force: true, install: false });
    if (!result.ok) throw new Error(result.error);
    expect(gitSteps(f).slice(-2)).toEqual([['add', '--', ...GENERATED], GENERATED_COMMIT]);
    expect(f.files[`${DIR}/.env`]).toBe('SECRET=1');
  });

  it('plans the generated commit by path in a --force dry run', async () => {
    const f = fakeDeps({ files: { [`${DIR}/README.md`]: 'mine' }, dirs: [DIR] });
    withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT, force: true, dryRun: true, install: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.commands.slice(-2)).toEqual([
      'git add -- <generated files>',
      "git commit -q -m 'feat: generate initial app'",
    ]);
  });

  it('skips the generated commit when the scaffold was not committed', async () => {
    const f = fakeDeps({
      run: (cmd, args) => (cmd === 'git' && args[0] === 'rev-parse' ? { code: 0, stdout: 'true\n', stderr: '' } : OK),
    });
    withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT, install: false });
    if (!result.ok) throw new Error(result.error);
    expect(result.generated).toEqual(GENERATED);
    expect(gitSteps(f)).toEqual([['rev-parse', '--is-inside-work-tree']]);
    expect(result.actions).toEqual([
      SKIPPED_INSTALL,
      `${DIR} is inside an existing git repository, so the scaffold was not committed. Commit it yourself.`,
      'The generated files were not committed because the scaffold was not committed. Commit them yourself.',
    ]);
  });

  it.each(['add', 'commit'])('keeps the generated files and names the manual commit when git %s fails', async (step) => {
    let scaffoldCommitted = false;
    const f = fakeDeps({
      run: (cmd, args) => {
        if (cmd !== 'git') return OK;
        if (args[0] === 'rev-parse') return NOT_A_REPO;
        if (args[0] === 'commit' && !scaffoldCommitted) {
          scaffoldCommitted = true;
          return OK;
        }
        return scaffoldCommitted && args[0] === step ? { code: 1, stdout: '', stderr: 'fatal: index.lock exists\n' } : OK;
      },
    });
    withAsk(f);
    const result = await create(f.deps, { prompt: PROMPT, install: false });
    if (!result.ok) throw new Error(result.error);
    expect(f.files[`${DIR}/src/components/Stat.tsx`]).toBe(STAT_SOURCE);
    expect(result.actions.at(-1)).toBe(
      `git ${step} failed: fatal: index.lock exists. The generated files were not committed; run: git add -A && git commit -q -m 'feat: generate initial app'`,
    );
  });
});

describe('createNewAppAsk', () => {
  it('asks once with claude in print mode from the new app folder', async () => {
    const calls: Array<{ command: string; args: string[]; options: { cwd?: string } }> = [];
    const spawnFn = ((command: string, args: string[], options: { cwd?: string }) => {
      calls.push({ command, args, options });
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => {},
      });
      queueMicrotask(() => {
        child.stdout.write('  reply  \n');
        child.emit('close', 0);
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const ask = createNewAppAsk(DIR, 'haiku', spawnFn);
    expect(await ask('make an app', 'new-app')).toBe('reply');
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('claude');
    expect(calls[0].args).toEqual(nexusArgs('make an app', 'haiku'));
    expect(calls[0].options.cwd).toBe(DIR);
  });
});
