import { describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HELP_TEXT } from './cliArgs';
import { CLAUDE_MISSING_MESSAGE, runCli, type CliRuntime } from './cli';
import type { StartServerOptions } from './main';
import type { DoctorDeps } from './doctor';
import type { InitDeps } from './init';
import type { MobbinTokens } from './mobbinAuth';
import { MobbinError } from './mobbinMcp';
import type { NewAppDeps } from './newApp';
import type { AskFn } from './redesign';

function runtime(overrides: Partial<CliRuntime> = {}): {
  rt: CliRuntime;
  stdout: string[];
  stderr: string[];
  started: StartServerOptions[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const started: StartServerOptions[] = [];
  const rt: CliRuntime = {
    cwd: '/apps/shop',
    version: '0.1.0',
    env: { PATH: '/usr/local/bin' },
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    isExecutable: (file) => file === '/usr/local/bin/claude',
    isDirectory: () => true,
    exists: () => true,
    start: (options) => {
      started.push(options);
    },
    ...overrides,
  };
  return { rt, stdout, stderr, started };
}

describe('runCli', () => {
  it('prints help without checking for claude', () => {
    const { rt, stdout, stderr, started } = runtime({ isExecutable: () => false });
    expect(runCli(['--help'], rt)).toBe(0);
    expect(stdout.join('\n')).toContain('--pool-size');
    expect(stdout.join('\n')).toContain('expo-swipe mobbin login|status|logout [--json]');
    expect(stdout.join('\n')).toContain('--mobbin');
    expect(stderr).toEqual([]);
    expect(started).toEqual([]);
  });

  it('prints the version', () => {
    const { rt, stdout, started } = runtime();
    expect(runCli(['--version'], rt)).toBe(0);
    expect(stdout).toEqual(['0.1.0']);
    expect(started).toEqual([]);
  });

  it.each([
    [['mobbin', '--help'], {}],
    [['new', '--help'], { SWIPE_MODEL: 'not a model' }],
    [['doctor', '--root', '--help'], { SWIPE_METRO_PORT: 'abc' }],
    [['--help'], { SWIPE_PORT: 'abc' }],
    [['--port', 'abc', '--help'], {}],
  ])('prints help for %p even when another setting is wrong', async (argv, env) => {
    const { rt, stdout, stderr, started } = runtime({ env });
    expect(await runCli(argv, rt)).toBe(0);
    expect(stdout).toEqual([HELP_TEXT.trimEnd()]);
    expect(stderr).toEqual([]);
    expect(started).toEqual([]);
  });

  it('prints the version even when an environment setting is wrong', () => {
    const { rt, stdout, stderr } = runtime({ env: { SWIPE_PORT: 'abc' } });
    expect(runCli(['--version'], rt)).toBe(0);
    expect(stdout).toEqual(['0.1.0']);
    expect(stderr).toEqual([]);
  });

  it.each([
    [['doctor', '--version']],
    [['init', '--version']],
    [['mobbin', '--version']],
    [['mobbin', 'login', '--version']],
    [['new', '--version']],
  ])('prints the version for %p without running the subcommand', async (argv) => {
    const { rt, stdout, stderr } = runtime();
    expect(await runCli(argv, rt)).toBe(0);
    expect(stdout).toEqual(['0.1.0']);
    expect(stderr).toEqual([]);
  });

  it('exits with one clear line when claude is not on PATH', () => {
    const { rt, stdout, stderr, started } = runtime({ isExecutable: () => false, platform: 'darwin' });
    expect(runCli([], rt)).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([CLAUDE_MISSING_MESSAGE]);
    expect(CLAUDE_MISSING_MESSAGE).toContain('Claude Code');
    expect(CLAUDE_MISSING_MESSAGE).toContain('--model apple');
    expect(CLAUDE_MISSING_MESSAGE).not.toContain('\n');
    expect(started).toEqual([]);
  });

  it("suggests Apple's model only on macOS", () => {
    for (const [platform, suggested] of [['darwin', true], ['linux', false]] as const) {
      const { rt, stderr } = runtime({ isExecutable: () => false, platform });
      expect(runCli([], rt)).toBe(1);
      expect(stderr[0].includes('--model apple')).toBe(suggested);
    }
  });

  it('does not start in a folder without a package.json', () => {
    const { rt, stdout, stderr, started } = runtime({ exists: (path) => path !== '/apps/shop/package.json' });
    expect(runCli([], rt)).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([
      'No package.json in /apps/shop. Run expo-swipe in your app folder, or pass it with --root <dir>.',
    ]);
    expect(started).toEqual([]);
  });

  it('starts the server with parsed flags winning over env', () => {
    const { rt, stderr, started } = runtime({
      env: { PATH: '/usr/local/bin', SWIPE_ROOT: '/env/app', SWIPE_PORT: '5000' },
    });
    expect(runCli(['--port', '6000', '--lan'], rt)).toBe(0);
    expect(stderr).toEqual([]);
    expect(started).toEqual([
      {
        root: '/env/app',
        port: 6000,
        poolSize: 8,
        lan: true,
        tokenFile: '/apps/shop/.swipe-token',
        figmaToken: undefined,
        tokens: undefined,
        pr: false,
        remote: false,
        pairScheme: undefined,
        metroPort: 8081,
        deviceLabel: undefined,
        mobbin: false,
        askTimeoutMs: 90_000,
      },
    ]);
  });

  it('passes a start-up failure on to the caller', async () => {
    const { rt } = runtime({ start: () => Promise.reject(new Error('Port 4318 is already in use.')) });
    expect(async () => await runCli([], rt)).toThrow('Port 4318 is already in use.');
  });

  it('passes remote mode and the pairing scheme to the server', () => {
    const { rt, started } = runtime();
    expect(runCli(['--remote', '--pair-scheme', 'swipeshop'], rt)).toBe(0);
    expect(started[0].remote).toBe(true);
    expect(started[0].pairScheme).toBe('swipeshop');
  });

  it('passes pull request mode to the server', () => {
    const { rt, started } = runtime();
    expect(runCli(['--pr'], rt)).toBe(0);
    expect(started[0].pr).toBe(true);
  });

  it('passes --tokens or SWIPE_TOKENS to the server', () => {
    const fromEnv = runtime({ env: { PATH: '/usr/local/bin', SWIPE_TOKENS: '/env/tokens.json' } });
    expect(runCli([], fromEnv.rt)).toBe(0);
    expect(fromEnv.started[0].tokens).toBe('/env/tokens.json');
    const fromFlag = runtime({
      env: { PATH: '/usr/local/bin', SWIPE_TOKENS: '/env/tokens.json' },
    });
    expect(runCli(['--tokens', '/flag/theme.ts'], fromFlag.rt)).toBe(0);
    expect(fromFlag.started[0].tokens).toBe('/flag/theme.ts');
  });

  it('passes FIGMA_TOKEN from the environment to the server', () => {
    const { rt, started } = runtime({
      env: { PATH: '/usr/local/bin', FIGMA_TOKEN: '  figd_env_token  ' },
    });
    expect(runCli([], rt)).toBe(0);
    expect(started[0].figmaToken).toBe('figd_env_token');
  });

  it('reads the Figma token from --figma-token-file, which wins over FIGMA_TOKEN', () => {
    const { rt, started } = runtime({
      env: { PATH: '/usr/local/bin', FIGMA_TOKEN: 'figd_env_token' },
      readFile: (path) => {
        expect(path).toBe('/tokens/figma');
        return 'figd_file_token\n';
      },
    });
    expect(runCli(['--figma-token-file', '/tokens/figma'], rt)).toBe(0);
    expect(started[0].figmaToken).toBe('figd_file_token');
  });

  it('exits clearly when the Figma token file cannot be read, without printing its contents', () => {
    const { rt, stderr, started } = runtime({
      readFile: () => {
        throw new Error('ENOENT: no such file');
      },
    });
    expect(runCli(['--figma-token-file', '/missing/token'], rt)).toBe(1);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toContain('Figma token file');
    expect(started).toEqual([]);
  });

  it('passes --mobbin to startServer', () => {
    const fromFlag = runtime();
    expect(runCli(['--mobbin'], fromFlag.rt)).toBe(0);
    expect(fromFlag.started[0].mobbin).toBe(true);
    const fromEnv = runtime({ env: { PATH: '/usr/local/bin', SWIPE_MOBBIN: '1' } });
    expect(runCli([], fromEnv.rt)).toBe(0);
    expect(fromEnv.started[0].mobbin).toBe(true);
  });

  it.each([[[]], [['doctor']], [['doctor', '--json']], [['init', '--write']]])(
    'refuses an app folder that does not exist: %p',
    async (command) => {
      const { rt, stdout, stderr, started } = runtime({ isDirectory: (path) => path !== '/apps/shop/typo' });
      expect(await runCli([...command, '--root', 'typo'], rt)).toBe(1);
      expect(stdout).toEqual([]);
      expect(stderr).toEqual(['/apps/shop/typo is not a folder. Pass your app folder with --root <dir>.']);
      expect(started).toEqual([]);
    },
  );

  it('reports parse errors and does not start', () => {
    const { rt, stderr, started } = runtime();
    expect(runCli(['--port', 'nope'], rt)).toBe(1);
    expect(stderr[0]).toContain('port');
    expect(started).toEqual([]);
  });
});

describe('runCli subcommands', () => {
  const ROOT = '/apps/shop';
  const babelWithPlugin = `const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
module.exports = function (api) { api.cache(true); return { presets: ['babel-preset-expo'], plugins: [[swipePlugin, { root: __dirname }]] }; };
`;
  const guardedApp = `import { Fragment } from 'react';
import { SwipeProvider } from 'expo-swipe/expo';
const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;
export default function App() { return <SwipeRoot><View /></SwipeRoot>; }
`;

  function fixture() {
    const files: Record<string, string> = {
      [`${ROOT}/package.json`]: JSON.stringify({ dependencies: { expo: '~58.1.4', 'expo-ai': '^0.3.0' } }),
      [`${ROOT}/node_modules/expo-swipe/package.json`]: JSON.stringify({ version: '0.1.0' }),
      [`${ROOT}/node_modules/babel-preset-expo/package.json`]: JSON.stringify({ version: '15.0.0' }),
      [`${ROOT}/babel.config.js`]: babelWithPlugin,
      [`${ROOT}/App.tsx`]: guardedApp,
    };
    const written: Record<string, string> = {};
    const deps = {
      readFile: (path: string) => files[path] ?? null,
      exists: (path: string) => path in files,
      listDir: () => [],
      isExecutable: (file: string) => file === '/usr/local/bin/claude' || file === '/usr/local/bin/nexus',
      env: { PATH: '/usr/local/bin' },
      run: async (cmd: string, args: string[]) => {
        if (cmd === 'git' && args[0] === 'rev-parse') return { code: 0, stdout: 'true\n', stderr: '' };
        if (cmd === 'git' && args[0] === 'status') return { code: 0, stdout: '', stderr: '' };
        if (cmd === 'nexus') return { code: 0, stdout: 'Connection: on\nModel: auto\n', stderr: '' };
        return { code: 127, stdout: '', stderr: '' };
      },
      probeMetro: async () => 'metro' as const,
      resolveModule: (name: string, fromDir: string): string | null => {
        if (name.startsWith('node:')) return name;
        const parts = name.split('/');
        const pkg = name.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
        let dir = fromDir;
        for (;;) {
          const candidate = `${dir}/node_modules/${pkg}/package.json`;
          if (candidate in files) return candidate;
          const slash = dir.lastIndexOf('/');
          if (slash <= 0) return null;
          dir = dir.slice(0, slash);
        }
      },
      writeFile: (path: string, content: string) => {
        files[path] = content;
        written[path] = content;
      },
    };
    return { files, written, deps };
  }

  function subRuntime(f: ReturnType<typeof fixture>) {
    return runtime({
      cwd: ROOT,
      version: '0.1.0',
      doctorDeps: f.deps,
      initDeps: f.deps,
      env: { PATH: '/usr/local/bin' },
    });
  }

  it('doctor prints one line per check and exits 0 when everything passes', async () => {
    const f = fixture();
    const { rt, stdout, started } = subRuntime(f);
    const code = await runCli(['doctor'], rt);
    expect(code).toBe(0);
    expect(stdout.join('\n')).toContain('PASS  expo-swipe installed: node_modules 0.1.0 matches CLI 0.1.0');
    expect(stdout.join('\n')).toContain('PASS  Babel plugin: babel.config.js');
    expect(stdout.join('\n')).toContain('N/A   Metro /swipe-token route');
    expect(started).toEqual([]);
  });

  it('doctor exits 1 when a check fails and prints the fix', async () => {
    const f = fixture();
    f.files[`${ROOT}/babel.config.js`] = `module.exports = function (api) { api.cache(true); return { presets: ['babel-preset-expo'] }; };\n`;
    const { rt, stdout } = subRuntime(f);
    const code = await runCli(['doctor'], rt);
    expect(code).toBe(1);
    expect(stdout.join('\n')).toContain('FAIL  Babel plugin');
    expect(stdout.join('\n')).toContain('fix: npx expo-swipe init --write');
  });

  it('doctor --json prints the same results as JSON', async () => {
    const f = fixture();
    const { rt, stdout } = subRuntime(f);
    const code = await runCli(['doctor', '--json'], rt);
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout.join('\n'));
    expect(parsed.ok).toBe(true);
    expect(parsed.checks.find((c: any) => c.id === 'babel').status).toBe('pass');
  });

  it('init is a dry run by default and changes nothing', async () => {
    const f = fixture();
    f.files[`${ROOT}/App.tsx`] = `import { View } from 'react-native';\nexport default function App() { return <View />; }\n`;
    const before = f.files[`${ROOT}/App.tsx`];
    const { rt, stdout } = subRuntime(f);
    const code = await runCli(['init'], rt);
    expect(code).toBe(0);
    expect(stdout.join('\n')).toContain('+++ b/App.tsx');
    expect(stdout.join('\n')).toContain('Dry run: no files written');
    expect(f.files[`${ROOT}/App.tsx`]).toBe(before);
    expect(f.written).toEqual({});
  });

  it('init --write refuses a folder without a package.json instead of writing config into it', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/package.json`];
    delete f.files[`${ROOT}/babel.config.js`];
    const { rt, stdout, stderr } = subRuntime(f);
    expect(await runCli(['init', '--write'], rt)).toBe(1);
    expect(f.written).toEqual({});
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([
      'No package.json in /apps/shop. Run init in your app folder, or pass it with --root <dir>.',
    ]);
  });

  it('init --write says what to check when the folder cannot be written', async () => {
    const f = fixture();
    f.files[`${ROOT}/App.tsx`] = `import { View } from 'react-native';\nexport default function App() { return <View />; }\n`;
    f.deps.writeFile = (path) => {
      throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: 'EACCES' });
    };
    const { rt, stderr } = subRuntime(f);
    expect(await runCli(['init', '--write'], rt)).toBe(1);
    expect(stderr).toEqual([
      "Could not write the setup changes: EACCES: permission denied, open '/apps/shop/App.tsx'. Check that you can write to /apps/shop, then run init again.",
    ]);
  });

  it('init --write applies the changes and prints the doctor result', async () => {
    const f = fixture();
    f.files[`${ROOT}/App.tsx`] = `import { View } from 'react-native';\nexport default function App() { return <View />; }\n`;
    const { rt, stdout } = subRuntime(f);
    const code = await runCli(['init', '--write'], rt);
    expect(code).toBe(0);
    expect(f.written[`${ROOT}/App.tsx`]).toContain('<SwipeRoot>');
    expect(stdout.join('\n')).toContain('PASS  SwipeProvider behind __DEV__: App.tsx');
  });

  it('doctor --mobbin reports a missing Mobbin login with the fix', async () => {
    const f = fixture();
    const { rt, stdout } = runtime({
      cwd: ROOT,
      doctorDeps: { ...f.deps, env: { PATH: '/usr/local/bin', SWIPE_MOBBIN_TOKEN_FILE: '/home/dev/.swipe/mobbin.json' } },
    });
    const code = await runCli(['doctor', '--mobbin'], rt);
    expect(code).toBe(1);
    expect(stdout.join('\n')).toContain('FAIL  Mobbin connection: Mobbin is not connected');
    expect(stdout.join('\n')).toContain('fix: npx expo-swipe mobbin login');
  });

  it('init --write refuses an untracked config file and explains how to proceed', async () => {
    const f = fixture();
    f.files[`${ROOT}/App.tsx`] = `import { View } from 'react-native';\nexport default function App() { return <View />; }\n`;
    const before = f.files[`${ROOT}/App.tsx`];
    f.deps.run = async (cmd: string, args: string[]) => {
      if (cmd === 'git' && args[0] === 'status' && args.includes('App.tsx')) {
        return { code: 0, stdout: '?? App.tsx\n', stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'status') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'rev-parse') return { code: 0, stdout: 'true\n', stderr: '' };
      if (cmd === 'nexus') return { code: 0, stdout: 'Connection: on\nModel: auto\n', stderr: '' };
      return { code: 127, stdout: '', stderr: '' };
    };
    const { rt, stderr } = subRuntime(f);
    const code = await runCli(['init', '--write'], rt);
    expect(code).toBe(1);
    expect(f.written).toEqual({});
    expect(f.files[`${ROOT}/App.tsx`]).toBe(before);
    const message = stderr.join('\n');
    expect(message).toContain('App.tsx');
    expect(message).toContain('untracked or has uncommitted changes');
    expect(message).toContain('Commit it');
    expect(message).toContain('--force');
  });

  it('recognises init and doctor only as the first argument', () => {
    const { rt, started, stderr } = runtime();
    expect(runCli(['--root', 'doctor'], rt)).toBe(0);
    expect(stderr).toEqual([]);
    expect(started[0].root).toBe('/apps/shop/doctor');
  });
});

describe('runCli mobbin', () => {
  const TOKEN_PATH = '/home/dev/.swipe/mobbin.json';
  const ACCESS = 'mobbin-access-secret-123';
  const REFRESH = 'mobbin-refresh-secret-456';
  const TOKENS: MobbinTokens = {
    accessToken: ACCESS,
    refreshToken: REFRESH,
    expiresAt: 1_900_000_000_000,
    clientId: 'client-1',
    tokenEndpoint: 'https://auth.mobbin.com/token',
  };

  function mobbinRuntime(deps: Partial<NonNullable<CliRuntime['mobbinDeps']>> = {}) {
    const calls = {
      login: [] as Array<Parameters<NonNullable<CliRuntime['mobbinDeps']>['login']>[0]>,
      read: [] as string[],
      clear: [] as string[],
    };
    const mobbinDeps: NonNullable<CliRuntime['mobbinDeps']> = {
      tokenPath: TOKEN_PATH,
      login: async (options) => {
        calls.login.push(options);
        return TOKENS;
      },
      readTokens: (path) => {
        calls.read.push(path);
        return null;
      },
      clearTokens: (path) => {
        calls.clear.push(path);
        return false;
      },
      ...deps,
    };
    return { ...runtime({ mobbinDeps }), calls };
  }

  function expectNoSecrets(lines: string[]) {
    const text = lines.join('\n');
    expect(text).not.toContain(ACCESS);
    expect(text).not.toContain(REFRESH);
  }

  it('mobbin status prints connected or not connected without printing tokens', async () => {
    const connected = mobbinRuntime({ readTokens: () => TOKENS });
    expect(await runCli(['mobbin', 'status'], connected.rt)).toBe(0);
    expect(connected.stdout).toEqual(['Mobbin: connected']);
    expectNoSecrets([...connected.stdout, ...connected.stderr]);

    const connectedJson = mobbinRuntime({ readTokens: () => TOKENS });
    expect(await runCli(['mobbin', 'status', '--json'], connectedJson.rt)).toBe(0);
    expect(connectedJson.stdout).toEqual(['{"connected":true}']);
    expectNoSecrets([...connectedJson.stdout, ...connectedJson.stderr]);

    const missing = mobbinRuntime();
    expect(await runCli(['mobbin', 'status'], missing.rt)).toBe(1);
    expect(missing.stdout).toEqual(["Mobbin: not connected. Run 'npx expo-swipe mobbin login'."]);
    expect(missing.calls.read).toEqual([TOKEN_PATH]);

    const missingJson = mobbinRuntime();
    expect(await runCli(['mobbin', 'status', '--json'], missingJson.rt)).toBe(1);
    expect(missingJson.stdout).toEqual(['{"connected":false}']);

    const empty = mobbinRuntime({ readTokens: () => ({ ...TOKENS, accessToken: '' }) });
    expect(await runCli(['mobbin', 'status', '--json'], empty.rt)).toBe(1);
    expect(empty.stdout).toEqual(['{"connected":false}']);
    expectNoSecrets([...empty.stdout, ...empty.stderr]);
  });

  it('mobbin login calls login and prints Mobbin connected. without printing tokens', async () => {
    const { rt, stdout, stderr, started, calls } = mobbinRuntime();
    expect(await runCli(['mobbin', 'login'], rt)).toBe(0);
    expect(calls.login.map((options) => options.tokenPath)).toEqual([TOKEN_PATH]);
    expect(stdout).toEqual(['Mobbin connected.']);
    expect(stderr).toEqual([]);
    expect(started).toEqual([]);
    expectNoSecrets([...stdout, ...stderr]);
  });

  it('mobbin login always prints the sign-in URL, then a waiting line, before it connects', async () => {
    const authorizeUrl = 'https://auth.mobbin.com/authorize?client_id=client-1&state=abc&code_challenge=xyz';
    const { rt, stdout, stderr } = mobbinRuntime({
      login: async (options) => {
        await options.onAuthorizeUrl(authorizeUrl);
        return TOKENS;
      },
    });

    expect(await runCli(['mobbin', 'login'], rt)).toBe(0);

    expect(stdout).toEqual([
      `Opening Mobbin login in your browser. If it does not open, visit: ${authorizeUrl}`,
      'Waiting for the Mobbin login to finish in the browser (Ctrl+C to cancel).',
      'Mobbin connected.',
    ]);
    expect(stderr).toEqual([]);
    expectNoSecrets([...stdout, ...stderr]);
  });

  it('mobbin login prints a MobbinError message and exits 1', async () => {
    const { rt, stdout, stderr } = mobbinRuntime({
      login: async () => {
        throw new MobbinError('failed', 'Mobbin login timed out. Run it again.');
      },
    });
    expect(await runCli(['mobbin', 'login'], rt)).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(['Mobbin login timed out. Run it again.']);
  });

  it('mobbin logout clears tokens and prints Mobbin disconnected.', async () => {
    const cleared = mobbinRuntime({ clearTokens: () => true });
    expect(await runCli(['mobbin', 'logout'], cleared.rt)).toBe(0);
    expect(cleared.stdout).toEqual(['Mobbin disconnected.']);

    const absent = mobbinRuntime();
    expect(await runCli(['mobbin', 'logout'], absent.rt)).toBe(0);
    expect(absent.calls.clear).toEqual([TOKEN_PATH]);
    expect(absent.stdout).toEqual(['Mobbin was not connected.']);
  });

  it('mobbin --help prints usage without running the action', async () => {
    const { rt, stdout, calls } = mobbinRuntime();
    expect(await runCli(['mobbin', 'login', '--help'], rt)).toBe(0);
    expect(stdout.join('\n')).toContain('expo-swipe mobbin login|status|logout [--json]');
    expect(calls.login).toEqual([]);
  });

  it('mobbin without an action reports the error and usage hint', async () => {
    const { rt, stderr, calls } = mobbinRuntime();
    expect(await runCli(['mobbin'], rt)).toBe(1);
    expect(stderr).toEqual([
      'Missing mobbin action: login, status or logout',
      'Run expo-swipe --help for usage.',
    ]);
    expect(calls.read).toEqual([]);
  });

  it('uses SWIPE_MOBBIN_TOKEN_FILE for the default token path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swipe-mobbin-cli-'));
    const tokenPath = join(dir, 'mobbin.json');
    try {
      writeFileSync(tokenPath, JSON.stringify(TOKENS));
      const { rt, stdout } = runtime({ env: { PATH: '/usr/local/bin', SWIPE_MOBBIN_TOKEN_FILE: tokenPath } });
      expect(await runCli(['mobbin', 'status'], rt)).toBe(0);
      expect(stdout).toEqual(['Mobbin: connected']);
      const logout = runtime({ env: { PATH: '/usr/local/bin', SWIPE_MOBBIN_TOKEN_FILE: tokenPath } });
      expect(await runCli(['mobbin', 'logout'], logout.rt)).toBe(0);
      expect(logout.stdout).toEqual(['Mobbin disconnected.']);
      expect(existsSync(tokenPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('runCli new', () => {
  const CWD = '/work';
  const OK = { code: 0, stdout: '', stderr: '' };

  function newFixture(options: { files?: Record<string, string>; npmCode?: number } = {}) {
    const files: Record<string, string> = { ...options.files };
    const dirs = new Set<string>(['/', CWD]);
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const deps: NewAppDeps = {
      exists: (path) => path in files || dirs.has(path),
      listDir: (path) => {
        if (!dirs.has(path)) return null;
        return Object.keys(files)
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1).split('/')[0]);
      },
      mkdir: (path) => {
        dirs.add(path);
      },
      writeFile: (path, content) => {
        files[path] = content;
      },
      removeFile: (path) => {
        delete files[path];
      },
      readFile: (path) => files[path] ?? null,
      run: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'npm') return { code: options.npmCode ?? 0, stdout: '', stderr: 'npm ERR! offline\n' };
        if (cmd === 'git' && args[0] === 'rev-parse') return { code: 128, stdout: '', stderr: '' };
        return OK;
      },
      env: {},
    };
    return { files, calls, deps };
  }

  function newRuntime(deps: NewAppDeps) {
    return runtime({ cwd: CWD, version: '0.6.2', newDeps: deps, isExecutable: () => false });
  }

  it('scaffolds the app, prints files and next steps, and exits 0 without checking for claude', async () => {
    const f = newFixture();
    const { rt, stdout, stderr, started } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app'], rt);
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    expect(started).toEqual([]);
    const out = stdout.join('\n');
    expect(stdout[0]).toBe('Installing dependencies with npm install (this can take a minute)...');
    expect(out).toContain('Created my-app in /work/my-app');
    expect(out).toContain('  app/_layout.tsx');
    expect(out).toContain('Next steps:');
    expect(out).toContain('  cd /work/my-app');
    expect(out).toContain('  npx expo start --ios');
    expect(out).toContain('  npx expo-swipe (in a second terminal)');
    expect(JSON.parse(f.files['/work/my-app/package.json']).devDependencies['expo-swipe']).toBe('^0.6.2');
    expect(f.calls[0]).toEqual({ cmd: 'npm', args: ['install'] });
  });

  it('dry run prints the plan and writes nothing', async () => {
    const f = newFixture();
    const { rt, stdout } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app', '--dry-run'], rt);
    expect(code).toBe(0);
    const out = stdout.join('\n');
    expect(out).toContain('Dry run: nothing written or run.');
    expect(out).toContain('Would create my-app in /work/my-app');
    expect(out).toContain('Would run:');
    expect(out).toContain('  npm install');
    expect(f.files).toEqual({});
    expect(f.calls).toEqual([]);
  });

  it('prints the error and exits 1 when the scaffold fails', async () => {
    const f = newFixture({ files: { '/work/my-app/README.md': 'mine' } });
    f.deps.mkdir('/work/my-app');
    const { rt, stdout, stderr } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app'], rt);
    expect(code).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('/work/my-app is not empty');
    expect(Object.keys(f.files)).toEqual(['/work/my-app/README.md']);
  });

  it('exits 1 and names the retry command when npm install fails', async () => {
    const f = newFixture({ npmCode: 1 });
    const { rt, stderr } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app'], rt);
    expect(code).toBe(1);
    expect(stderr.join('\n')).toContain('npm install failed (exit 1)');
    expect(stderr.join('\n')).toContain('cd /work/my-app && npm install');
  });

  it('prints parse errors with the usage hint', async () => {
    const { rt, stderr } = newRuntime(newFixture().deps);
    const code = await runCli(['new'], rt);
    expect(code).toBe(1);
    expect(stderr).toEqual(['new needs a target directory: expo-swipe new <dir>', 'Run expo-swipe --help for usage.']);
  });

  it('prints help for new --help without writing', async () => {
    const f = newFixture();
    const { rt, stdout } = newRuntime(f.deps);
    const code = await runCli(['new', '--help'], rt);
    expect(code).toBe(0);
    expect(stdout.join('\n')).toContain('expo-swipe new <dir> [--prompt <text>] [--model <name>] [--no-install] [--dry-run] [--force]');
    expect(stdout.join('\n')).toContain('--prompt <text> then asks the model for the first screens and commits them');
    expect(f.files).toEqual({});
  });

  it('lists new in the top-level help', () => {
    const { rt, stdout } = runtime();
    expect(runCli(['--help'], rt)).toBe(0);
    expect(stdout.join('\n')).toContain('expo-swipe new <dir> [--prompt <text>] [--model <name>] [--no-install] [--dry-run] [--force]');
  });

  it('uses the folder name as the app name', async () => {
    const f = newFixture();
    const { rt } = newRuntime(f.deps);
    await runCli(['new', 'Habit Tracker', '--no-install'], rt);
    const appJson = JSON.parse(f.files['/work/Habit Tracker/app.json']);
    expect(appJson.expo).toMatchObject({ name: 'Habit Tracker', slug: 'habit-tracker' });
  });

  it('prints what it actually did on a real run', async () => {
    const f = newFixture();
    const { rt, stdout } = newRuntime(f.deps);
    await runCli(['new', 'my-app', '--no-install'], rt);
    const out = stdout.join('\n');
    expect(out).toContain('Skipped npm install (--no-install).');
    expect(out).toContain('Committed the scaffold to a new git repository (chore: scaffold my-app).');
    expect(out).not.toContain('Would run:');
  });

  const PROMPT = 'a habit tracker';
  const REPLY = [
    '```tsx',
    '// file: app/index.tsx',
    "import { Text } from 'react-native';",
    'export default function HomeScreen() { return <Text>Habits</Text>; }',
    '```',
    '```tsx',
    '// file: src/components/Streak.tsx',
    "import { Text } from 'react-native';",
    'export function Streak() { return <Text>3</Text>; }',
    '```',
  ].join('\n');

  function withAsk(deps: NewAppDeps, reply: string): string[] {
    const prompts: string[] = [];
    const ask: AskFn = async (prompt) => {
      prompts.push(prompt);
      return reply;
    };
    deps.ask = ask;
    return prompts;
  }

  it('new --prompt generates the app, prints the generated files and next steps, and exits 0', async () => {
    const f = newFixture();
    const prompts = withAsk(f.deps, REPLY);
    const { rt, stdout, stderr } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app', '--prompt', PROMPT], rt);
    expect(stderr).toEqual([]);
    expect(code).toBe(0);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(PROMPT);
    const out = stdout.join('\n');
    expect(out).toContain('Generated 2 files:\n  app/index.tsx\n  src/components/Streak.tsx');
    expect(out).toContain('Committed the generated files (feat: generate initial app).');
    expect(out).toContain('Next steps:\n  cd /work/my-app\n  npx expo start --ios\n  npx expo-swipe (in a second terminal)');
    expect(f.files['/work/my-app/src/components/Streak.tsx']).toContain('Streak');
    expect(f.calls.at(-1)).toEqual({ cmd: 'git', args: ['commit', '-q', '-m', 'feat: generate initial app'] });
  });

  it('new --prompt exits 1 when no reply has a component under src/components/', async () => {
    const f = newFixture();
    const prompts = withAsk(f.deps, REPLY.split('\n').slice(0, 5).join('\n'));
    const { rt, stderr } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app', '--prompt', PROMPT, '--no-install'], rt);
    expect(code).toBe(1);
    expect(prompts).toHaveLength(2);
    expect(stderr).toEqual([
      'Could not generate the app: reply must include at least one component file under src/components/; the reply returned app/index.tsx. The scaffold in /work/my-app is intact; to try again, run npx expo-swipe new with --prompt in a new folder.',
    ]);
  });

  it('new --prompt exits 1 and prints the generation error', async () => {
    const f = newFixture();
    withAsk(f.deps, ['```tsx', '// file: package.json', '{}', '```'].join('\n'));
    const { rt, stderr } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app', '--prompt', PROMPT, '--no-install'], rt);
    expect(code).toBe(1);
    expect(stderr).toEqual([
      'Could not generate the app: package.json: is part of the scaffold and cannot be changed. The scaffold in /work/my-app is intact; to try again, run npx expo-swipe new with --prompt in a new folder.',
    ]);
    expect(f.files['/work/my-app/app/_layout.tsx']).toContain('SwipeProvider');
  });

  it('new --prompt --dry-run prints the planned prompt call without asking or writing', async () => {
    const f = newFixture();
    const prompts = withAsk(f.deps, REPLY);
    const { rt, stdout } = newRuntime(f.deps);
    const code = await runCli(['new', 'my-app', '--prompt', PROMPT, '--dry-run'], rt);
    expect(code).toBe(0);
    expect(stdout.join('\n')).toContain(`Would run:\n  npm install\n  git init -q\n  git add -A\n  git commit -q -m 'chore: scaffold my-app'\n  ask the model to generate the app from: "${PROMPT}"`);
    expect(prompts).toEqual([]);
    expect(f.files).toEqual({});
    expect(f.calls).toEqual([]);
  });

  it.each([[[]], [['--dry-run']]])(
    'new --prompt %p refuses before writing when claude is not on PATH',
    async (extra) => {
      const f = newFixture();
      const { rt, stdout, stderr } = newRuntime(f.deps);
      const code = await runCli(['new', 'my-app', '--prompt', PROMPT, ...extra], rt);
      expect(code).toBe(1);
      expect(stdout).toEqual([]);
      expect(stderr).toHaveLength(1);
      expect(stderr[0]).toContain("'claude' was not found on PATH");
      expect(stderr[0]).not.toContain('--model apple');
      expect(f.files).toEqual({});
      expect(f.calls).toEqual([]);
    },
  );

  it('new --prompt uses claude when it is on PATH', async () => {
    const f = newFixture();
    const { rt, stderr } = runtime({
      cwd: CWD,
      version: '0.6.2',
      newDeps: f.deps,
      env: { PATH: '/usr/local/bin' },
      isExecutable: (file) => file === '/usr/local/bin/claude',
    });
    const code = await runCli(['new', 'my-app', '--prompt', PROMPT, '--dry-run'], rt);
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  function promptRuntime(login: string, env: NodeJS.ProcessEnv = {}) {
    const f = newFixture({ npmCode: 1 });
    const { run } = f.deps;
    f.deps.run = async (cmd, args, options) => {
      const result = await run(cmd, args, options);
      return cmd === 'claude' ? { code: 1, stdout: login, stderr: '' } : result;
    };
    const { rt, stderr } = runtime({
      cwd: CWD,
      newDeps: f.deps,
      env: { PATH: '/usr/local/bin', ...env },
      isExecutable: (file) => file === '/usr/local/bin/claude',
    });
    return { f, rt, stderr };
  }

  it('new --prompt refuses before writing when claude is signed out', async () => {
    const { f, rt, stderr } = promptRuntime('{"loggedIn":false}');
    expect(await runCli(['new', 'my-app', '--prompt', PROMPT], rt)).toBe(1);
    expect(stderr).toEqual(["claude is not signed in. Run 'claude' once to sign in, then try again."]);
    expect(f.files).toEqual({});
    expect(f.calls).toEqual([{ cmd: 'claude', args: ['auth', 'status'] }]);
  });

  it('new --prompt --force goes on when the target folder has its own claude login', async () => {
    const { f, rt } = promptRuntime('{"loggedIn":false}');
    f.files['/work/my-app/.claude/settings.local.json'] = '{"env":{"ANTHROPIC_AUTH_TOKEN":"a"}}';
    await runCli(['new', 'my-app', '--prompt', PROMPT, '--force'], rt);
    expect(f.files['/work/my-app/package.json']).toBeDefined();
  });

  it.each([
    ['cannot tell if claude is signed in', '', {}, []],
    ['a gateway may sign in with custom headers', '{"loggedIn":false}', { ANTHROPIC_CUSTOM_HEADERS: 'X-Key: a' }, []],
    ['--model auto uses the Nexus login', '{"loggedIn":false}', {}, ['--model', 'auto']],
  ])('new --prompt goes on when %s', async (_why, login, env, extra) => {
    const { f, rt } = promptRuntime(login, env);
    await runCli(['new', 'my-app', '--prompt', PROMPT, ...extra], rt);
    expect(f.files['/work/my-app/package.json']).toBeDefined();
  });

  it('new --prompt does not check for Nexus', async () => {
    const f = newFixture({ npmCode: 1 });
    const { rt } = runtime({
      cwd: CWD,
      newDeps: f.deps,
      env: { PATH: '/usr/local/bin' },
      isExecutable: (file) => file === '/usr/local/bin/claude',
    });
    expect(await runCli(['new', 'my-app', '--prompt', PROMPT], rt)).toBe(1);
    expect(f.calls.length).toBeGreaterThan(0);
    expect(f.calls.filter((call) => JSON.stringify(call).includes('nexus'))).toEqual([]);
  });

  it('new --prompt refuses the on-device model, which cannot fit a whole app', async () => {
    const f = newFixture();
    const { rt, stderr } = runtime({ cwd: CWD, newDeps: f.deps });
    expect(await runCli(['new', 'my-app', '--prompt', PROMPT, '--model', 'apple'], rt)).toBe(1);
    expect(stderr.join('\n')).toContain('cannot generate a whole app');
    expect(f.files).toEqual({});
  });

  it('passes the model to the server and does not need claude for the on-device model', () => {
    const { rt, started, stderr } = runtime({ isExecutable: () => false });
    expect(runCli(['--model', 'apple'], rt)).toBe(0);
    expect(stderr).toEqual([]);
    expect(started[0].model).toBe('apple');
  });

  it('recognises new only as the first argument', () => {
    const { rt, started, stderr } = runtime();
    expect(runCli(['--root', 'new'], rt)).toBe(0);
    expect(stderr).toEqual([]);
    expect(started[0].root).toBe('/apps/shop/new');
  });
});
