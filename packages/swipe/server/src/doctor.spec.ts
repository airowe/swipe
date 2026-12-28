import { describe, expect, it } from 'bun:test';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  formatDoctorReport,
  formatFixLine,
  runDoctor,
  runModeChecks,
  type DoctorDeps,
  type DoctorOptions,
  type MetroProbeStatus,
} from './doctor';
import type { Runner, RunnerResult } from './prMode';

const ROOT = '/app';

const BABEL_WITH_PLUGIN = `const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [[swipePlugin, { root: __dirname }]] };
};
`;

const APP_TSX_GUARDED = `import { Fragment } from 'react';
import { SwipeProvider } from 'expo-swipe/expo';
const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;
export default function App() {
  return <SwipeRoot><View /></SwipeRoot>;
}
`;

const METRO_WITH_ROUTE = `const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const tokenFile = path.resolve(__dirname, '.swipe-token');
config.server.enhanceMiddleware = (middleware, server) => (req, res, next) => {
  if (req.method === 'GET' && req.url === '/swipe-token') { res.end(fs.readFileSync(tokenFile, 'utf8')); return; }
  middleware(req, res, next);
};
module.exports = config;
`;

const MOBBIN_TOKEN_PATH = '/home/dev/.swipe/mobbin.json';
const MOBBIN_ACCESS_TOKEN = 'mobbin-access-secret-123';
const MOBBIN_TOKENS = JSON.stringify({
  accessToken: MOBBIN_ACCESS_TOKEN,
  refreshToken: 'mobbin-refresh-secret-456',
  expiresAt: 1_900_000_000_000,
  clientId: 'client-1',
  tokenEndpoint: 'https://auth.mobbin.com/token',
});

const PACKAGE_JSON = JSON.stringify({
  name: 'shop',
  dependencies: { expo: '~58.1.4', 'react-native': '0.88.2', 'expo-dev-client': '~6.0.0', 'expo-ai': '^0.3.0' },
});

type Fixture = {
  platform?: NodeJS.Platform;
  files: Record<string, string>;
  dirs: string[];
  executables: string[];
  hangs?: string;
  run?: (cmd: string, args: string[]) => RunnerResult | Promise<RunnerResult>;
  probeMetro?: (port: number) => Promise<MetroProbeStatus>;
  env?: Record<string, string | undefined>;
};

function baseFixture(): Fixture {
  return {
    files: {
      [`${ROOT}/package.json`]: PACKAGE_JSON,
      [`${ROOT}/node_modules/expo-swipe/package.json`]: JSON.stringify({ name: 'expo-swipe', version: '0.5.0' }),
      [`${ROOT}/node_modules/babel-preset-expo/package.json`]: JSON.stringify({ name: 'babel-preset-expo', version: '15.0.0' }),
      [`${ROOT}/babel.config.js`]: BABEL_WITH_PLUGIN,
      [`${ROOT}/App.tsx`]: APP_TSX_GUARDED,
      [`${ROOT}/.gitignore`]: 'node_modules\n.swipe-token\n',
      [`${ROOT}/app.json`]: JSON.stringify({ expo: { name: 'Shop', slug: 'shop', scheme: 'shop' } }, null, 2),
      [`${ROOT}/metro.config.js`]: METRO_WITH_ROUTE,
      [MOBBIN_TOKEN_PATH]: MOBBIN_TOKENS,
    },
    dirs: [],
    executables: ['claude', 'nexus', 'cloudflared', 'gh'],
    run: defaultRun,
    probeMetro: async () => 'metro',
    env: { PATH: '/bin', SWIPE_MOBBIN_TOKEN_FILE: MOBBIN_TOKEN_PATH },
  };
}

function defaultRun(cmd: string, args: string[]): RunnerResult {
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return ok('true\n');
  if (cmd === 'git' && args[0] === 'remote' && args.length === 1) return ok('origin\n');
  if (cmd === 'git' && args[0] === 'symbolic-ref') return ok('main\n');
  if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') return ok('abc123\n');
  if (cmd === 'git' && args[0] === 'ls-remote') return ok('');
  if (cmd === 'nexus' && args[0] === 'claude' && args[1] === 'status') {
    return ok('Claude Code\nConnection: on\nProvider: Fireworks\nAuth: X-Fireworks-Api-Key header in settings.json\nModel: auto\n');
  }
  if (cmd === 'gh' && args[0] === 'auth') return ok('Logged in to github.com account tester\n');
  if (cmd === 'claude' && args[0] === 'auth' && args[1] === 'status') return ok('{ "loggedIn": true }\n');
  return { code: 127, stdout: '', stderr: `unexpected command ${cmd} ${args.join(' ')}` };
}

function fixtureResolveModule(fixture: Fixture) {
  const exists = (path: string) =>
    path in fixture.files ||
    fixture.dirs.includes(path) ||
    Object.keys(fixture.files).some((key) => key.startsWith(`${path}/`));
  return (name: string, fromDir: string): string | null => {
    if (name.startsWith('node:')) return name;
    if (name.startsWith('.') || name.startsWith('/')) {
      const target = name.startsWith('/') ? name : `${fromDir}/${name}`;
      return exists(target) || exists(`${target}/index.js`) ? target : null;
    }
    const parts = name.split('/');
    const pkg = name.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    let dir = fromDir;
    for (;;) {
      const candidate = `${dir}/node_modules/${pkg}/package.json`;
      if (exists(candidate)) return candidate;
      const slash = dir.lastIndexOf('/');
      if (slash <= 0) return null;
      dir = dir.slice(0, slash);
    }
  };
}

function makeDeps(fixture: Fixture): DoctorDeps {
  const run: Runner = async (cmd, args, options) => {
    if (cmd === fixture.hangs && options?.timeoutMs !== undefined) {
      return { code: 124, stdout: '', stderr: '', timedOut: true };
    }
    if (fixture.run) return fixture.run(cmd, args);
    return { code: 127, stdout: '', stderr: 'no runner' };
  };
  return {
    readFile: (path) => fixture.files[path] ?? null,
    exists: (path) => path in fixture.files || fixture.dirs.includes(path),
    listDir: (path) => {
      const prefix = `${path}/`;
      const names = new Set<string>();
      for (const key of Object.keys(fixture.files)) {
        if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split('/')[0]);
      }
      return [...names];
    },
    platform: fixture.platform ?? 'darwin',
    isExecutable: (file) => fixture.executables.some((name) => file.endsWith(`/${name}`)),
    env: fixture.env ?? { PATH: '/bin' },
    run,
    probeMetro: fixture.probeMetro ?? (async () => 'metro'),
    resolveModule: fixtureResolveModule(fixture),
  };
}

function options(overrides: Partial<DoctorOptions> = {}): DoctorOptions {
  return { root: ROOT, version: '0.5.0', lan: false, remote: false, pr: false, mobbin: false, ...overrides };
}

async function checkById(
  id: string,
  fixture: Fixture,
  opts: Partial<DoctorOptions> = {},
) {
  const report = await runDoctor(options(opts), makeDeps(fixture));
  const check = report.checks.find((c) => c.id === id);
  if (!check) throw new Error(`missing check ${id}`);
  return check;
}

describe('runDoctor', () => {
  it('does not contact GitHub, the git remote or Metro for modes that are off', async () => {
    const calls: string[] = [];
    const fixture: Fixture = {
      ...baseFixture(),
      run: (cmd, args) => {
        calls.push([cmd, ...args].join(' '));
        return defaultRun(cmd, args);
      },
      probeMetro: async (port) => {
        calls.push(`probe ${port}`);
        return 'metro';
      },
    };
    const report = await runDoctor(options(), makeDeps(fixture));
    expect(calls).toEqual(['git rev-parse --is-inside-work-tree', 'claude auth status']);
    expect(report.checks.slice(-4).map(({ id, status, detail }) => [id, status, detail])).toEqual([
      ['metro', 'skip', 'not applicable (requires --remote)'],
      ['gh', 'skip', 'not applicable (requires --pr)'],
      ['push-remote', 'skip', 'not applicable (requires --pr)'],
      ['mobbin', 'skip', 'not applicable (requires --mobbin)'],
    ]);
  });

  it('passes local checks and skips mode checks when no mode flag is given', async () => {
    const report = await runDoctor(options(), makeDeps(baseFixture()));
    expect(report.ok).toBe(true);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    for (const id of ['package', 'babel', 'provider', 'git', 'claude']) {
      expect(byId[id].status).toBe('pass');
    }
    for (const id of ['nexus', 'metro-token', 'token-gitignore', 'scheme', 'dev-client', 'cloudflared', 'metro', 'gh', 'push-remote', 'mobbin']) {
      expect(byId[id].status).toBe('skip');
    }
  });

  it('passes every applicable check with --lan --remote --pr --mobbin', async () => {
    const report = await runDoctor(
      options({ lan: true, remote: true, pr: true, mobbin: true }),
      makeDeps(baseFixture()),
    );
    expect(report.ok).toBe(true);
    const notPassed = report.checks.filter((c) => c.status !== 'pass').map((c) => c.id);
    expect(notPassed.sort()).toEqual(['apple-model', 'nexus']);
  });

  describe('package check', () => {
    it('fails when expo-swipe is not installed', async () => {
      const fixture = baseFixture();
      delete fixture.files[`${ROOT}/node_modules/expo-swipe/package.json`];
      const check = await checkById('package', fixture);
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('npm install --save-dev expo-swipe');
    });

    it('fails when the installed version differs from the CLI', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/node_modules/expo-swipe/package.json`] = JSON.stringify({ version: '0.4.0' });
      const check = await checkById('package', fixture);
      expect(check.status).toBe('fail');
      expect(check.detail).toContain('0.4.0');
      expect(check.detail).toContain('0.5.0');
    });

    it('says it cannot tell when the installed package manifest is unreadable', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/node_modules/expo-swipe/package.json`] = '{ broken';
      const check = await checkById('package', fixture);
      expect(check.status).toBe('unknown');
    });

    it('fails when node_modules does not satisfy the version package.json expects, even when the local CLI matches it', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/package.json`] = JSON.stringify({
        dependencies: { expo: '~58.1.4' },
        devDependencies: { 'expo-swipe': '^0.6.0' },
      });
      fixture.files[`${ROOT}/node_modules/expo-swipe/package.json`] = JSON.stringify({ version: '0.5.0' });
      const check = await checkById('package', fixture, { version: '0.5.0' });
      expect(check.status).toBe('fail');
      expect(check.detail).toContain('0.5.0');
      expect(check.detail).toContain('^0.6.0');
      expect(check.fix).toContain('npm install');
    });

    it('passes and says what is compared when node_modules matches package.json', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/package.json`] = JSON.stringify({
        dependencies: { expo: '~58.1.4' },
        devDependencies: { 'expo-swipe': '^0.5.0' },
      });
      const check = await checkById('package', fixture, { version: '0.5.0' });
      expect(check.status).toBe('pass');
      expect(check.detail).toBe('node_modules 0.5.0 matches package.json "^0.5.0"');
    });
  });

  describe('babel check', () => {
    it('fails when there is no Babel config', async () => {
      const fixture = baseFixture();
      delete fixture.files[`${ROOT}/babel.config.js`];
      const check = await checkById('babel', fixture);
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('expo-swipe init');
    });

    it('fails when the Babel config has no Swipe plugin', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/babel.config.js`] = `module.exports = function (api) { api.cache(true); return { presets: ['babel-preset-expo'] }; };\n`;
      const check = await checkById('babel', fixture);
      expect(check.status).toBe('fail');
    });

    it('says it cannot tell when the Babel config cannot be parsed', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/babel.config.js`] = 'module.exports = (';
      const check = await checkById('babel', fixture);
      expect(check.status).toBe('unknown');
      expect(check.detail).toBeTruthy();
    });

    it('fails when a preset in an existing config is not resolvable from the app folder', async () => {
      const fixture = baseFixture();
      delete fixture.files[`${ROOT}/node_modules/babel-preset-expo/package.json`];
      fixture.files[`${ROOT}/node_modules/expo/package.json`] = JSON.stringify({ name: 'expo', version: '58.1.4' });
      fixture.files[`${ROOT}/node_modules/expo/node_modules/babel-preset-expo/package.json`] =
        JSON.stringify({ name: 'babel-preset-expo', version: '15.0.0' });
      const check = await checkById('babel', fixture);
      expect(check.status).toBe('fail');
      expect(check.detail).toContain('babel-preset-expo');
      expect(check.fix).toContain('init --write');
    });

    it('passes when the preset is resolved through expo', async () => {
      const fixture = baseFixture();
      delete fixture.files[`${ROOT}/node_modules/babel-preset-expo/package.json`];
      fixture.files[`${ROOT}/node_modules/expo/package.json`] = JSON.stringify({ name: 'expo', version: '58.1.4' });
      fixture.files[`${ROOT}/node_modules/expo/node_modules/babel-preset-expo/package.json`] =
        JSON.stringify({ name: 'babel-preset-expo', version: '15.0.0' });
      fixture.files[`${ROOT}/babel.config.js`] = `const path = require('path');
const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
const expoPreset = require.resolve('babel-preset-expo', { paths: [path.dirname(require.resolve('expo/package.json'))] });
module.exports = function (api) {
  api.cache(true);
  return { presets: [expoPreset], plugins: [[swipePlugin, { root: __dirname }]] };
};
`;
      const check = await checkById('babel', fixture);
      expect(check.status).toBe('pass');
    });
  });

  describe('provider check', () => {
    it('fails when SwipeProvider is missing', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/App.tsx`] = `import { View } from 'react-native';\nexport default function App() { return <View />; }\n`;
      const check = await checkById('provider', fixture);
      expect(check.status).toBe('fail');
    });

    it('fails when SwipeProvider is not guarded by __DEV__', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/App.tsx`] = `import { SwipeProvider } from 'expo-swipe/expo';\nexport default function App() { return <SwipeProvider><View /></SwipeProvider>; }\n`;
      const check = await checkById('provider', fixture);
      expect(check.status).toBe('fail');
      expect(check.detail).toContain('__DEV__');
    });

    it('says it cannot tell when no root component is found', async () => {
      const fixture = baseFixture();
      delete fixture.files[`${ROOT}/App.tsx`];
      const check = await checkById('provider', fixture);
      expect(check.status).toBe('unknown');
      expect(check.detail).toContain('App.tsx');
    });

    it('says it cannot tell when the root component cannot be parsed', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/App.tsx`] = 'export default function App( {';
      const check = await checkById('provider', fixture);
      expect(check.status).toBe('unknown');
    });
  });

  describe('git check', () => {
    it('fails outside a git repository', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'git' && args[0] === 'rev-parse'
          ? { code: 128, stdout: '', stderr: 'not a git repository' }
          : defaultRun(cmd, args);
      const check = await checkById('git', fixture);
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('git');
    });

    it('says it cannot tell when git is not installed', async () => {
      const fixture = baseFixture();
      fixture.run = () => ({ code: 127, stdout: '', stderr: 'git: command not found' });
      const check = await checkById('git', fixture);
      expect(check.status).toBe('unknown');
    });
  });

  describe('claude check', () => {
    it('fails when claude is not on PATH', async () => {
      const fixture = baseFixture();
      fixture.executables = ['nexus'];
      const check = await checkById('claude', fixture);
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('curl -fsSL https://claude.ai/install.sh | bash');
      expect(check.fix).toContain('https://code.claude.com/docs/en/setup');
      expect(check.fix).toContain('nexus claude on');
    });

    // Not a failure: Swipe may still work, so doctor keeps its exit code.
    const CANNOT_TELL = { status: 'pass', detail: '/bin/claude, could not tell if it is signed in' };

    const signedOut = (extra: object = {}): Fixture => ({
      ...baseFixture(),
      run: (cmd, args) =>
        cmd === 'claude'
          ? { code: 1, stdout: JSON.stringify({ loggedIn: false, authMethod: 'none', ...extra }), stderr: '' }
          : defaultRun(cmd, args),
    });

    it('passes when claude is signed in', async () => {
      const check = await checkById('claude', baseFixture());
      expect(check).toMatchObject({ status: 'pass', detail: '/bin/claude, signed in' });
    });

    it('fails when claude is signed out', async () => {
      const check = await checkById('claude', signedOut());
      expect(check).toMatchObject({ status: 'fail', detail: '/bin/claude is not signed in' });
      expect(check.fix).toBe("Run 'claude' once to sign in.");
    });

    const settings = (name: string) => JSON.stringify({ env: { [name]: 'secret-1' } });

    it.each([
      ['the environment', { env: { PATH: '/bin', ANTHROPIC_CUSTOM_HEADERS: 'X-Api-Key: secret-1' } }, {}],
      ['user settings', {}, { '/home/dev/.claude/settings.json': settings('ANTHROPIC_CUSTOM_HEADERS') }],
      ['project settings', {}, { [`${ROOT}/.claude/settings.json`]: settings('ANTHROPIC_API_KEY') }],
      ['local project settings', {}, { [`${ROOT}/.claude/settings.local.json`]: settings('ANTHROPIC_AUTH_TOKEN') }],
      ['settings above the app folder', {}, { '/.claude/settings.local.json': settings('ANTHROPIC_AUTH_TOKEN') }],
    ])('cannot tell when claude may sign in with %s', async (_where, overrides, files) => {
      const fixture = { ...signedOut({ configDirectory: '/home/dev/.claude' }), ...overrides };
      Object.assign(fixture.files, files);
      const check = await checkById('claude', fixture);
      expect(check).toMatchObject(CANNOT_TELL);
      expect(JSON.stringify(check)).not.toContain('secret-1');
    });

    it.each([
      ['an older claude without auth status', { code: 1, stdout: '', stderr: "error: unknown command 'status'" }],
      ['a claude that cannot run', { code: 127, stdout: '', stderr: '' }],
      ['an answer without a login', { code: 0, stdout: '{}', stderr: '' }],
      ['an answer that is not an object', { code: 0, stdout: 'null', stderr: '' }],
    ])('cannot tell with %s', async (_what, result) => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) => (cmd === 'claude' ? result : defaultRun(cmd, args));
      expect(await checkById('claude', fixture)).toMatchObject(CANNOT_TELL);
    });

    it('cannot tell when claude auth status does not answer', async () => {
      expect(await checkById('claude', { ...baseFixture(), hangs: 'claude' })).toMatchObject(CANNOT_TELL);
    });

    it('cannot tell when a settings file cannot be read', async () => {
      const deps = makeDeps(signedOut());
      const { readFile } = deps;
      deps.readFile = (path) => {
        if (path.endsWith('settings.json')) throw new Error('EACCES');
        return readFile(path);
      };
      const { checks } = await runDoctor(options(), deps);
      expect(checks.find((check) => check.id === 'claude')).toMatchObject(CANNOT_TELL);
    });

    it('leaves the login to the Nexus check with --model auto', async () => {
      expect((await checkById('claude', signedOut(), { model: 'auto' })).status).toBe('pass');
    });
  });

  describe('nexus check', () => {
    it('fails when nexus is missing and --model auto needs it', async () => {
      const fixture = baseFixture();
      fixture.executables = ['claude'];
      const check = await checkById('nexus', fixture, { model: 'auto' });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('curl -fsSL https://nexus.fireworks.ai/install.sh | bash');
      expect(check.fix).toContain('https://docs.fireworks.ai/nexus/quickstart');
      expect(check.fix).toContain('nexus claude on');
    });

    it('fails when Connection is not on and --model auto needs it', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'nexus'
          ? { code: 0, stdout: 'Connection: off\nModel: auto\n', stderr: '' }
          : defaultRun(cmd, args);
      const check = await checkById('nexus', fixture, { model: 'auto' });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('nexus claude on');
    });

    it('reports what the command says without printing keys or tokens', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'nexus'
          ? {
              code: 0,
              stdout:
                'Connection: on\nProvider: Fireworks\nAuth: X-Fireworks-Api-Key header in settings.json\nToken: sk-super-secret\nModel: auto\n',
              stderr: '',
            }
          : defaultRun(cmd, args);
      const check = await checkById('nexus', fixture, { model: 'auto' });
      expect(check.status).toBe('pass');
      expect(check.detail).toContain('Connection: on');
      expect(check.detail).not.toContain('sk-super-secret');
      expect(check.detail).not.toContain('X-Fireworks');
    });

    it('says it cannot tell when the status command does not answer', async () => {
      const fixture = baseFixture();
      fixture.hangs = 'nexus';
      expect(await checkById('nexus', fixture, { model: 'auto' })).toMatchObject({
        status: 'unknown',
        detail: 'nexus claude status did not answer within 10 seconds',
      });
    });

    it('says it cannot tell when the status output has no Connection line', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'nexus' ? { code: 0, stdout: 'something else\n', stderr: '' } : defaultRun(cmd, args);
      const check = await checkById('nexus', fixture, { model: 'auto' });
      expect(check.status).toBe('unknown');
    });

    it.each([[undefined], ['sonnet']])('is skipped with the model %p, even when Nexus is connected', async (model) => {
      const check = await checkById('nexus', baseFixture(), { model });
      expect(check.status).toBe('skip');
      expect(check.detail).toContain('--model auto');
    });
  });

  describe('on-device model', () => {
    it('needs xcrun instead of claude and nexus', async () => {
      const fixture = baseFixture();
      fixture.executables = ['xcrun'];
      expect((await checkById('claude', fixture, { model: 'apple' })).status).toBe('skip');
      expect((await checkById('nexus', fixture, { model: 'apple' })).status).toBe('skip');
      expect((await checkById('apple-model', fixture, { model: 'apple' })).status).toBe('pass');
      fixture.executables = [];
      const missing = await checkById('apple-model', fixture, { model: 'apple' });
      expect(missing.status).toBe('fail');
      expect(missing.fix).toContain('Xcode');
      expect((await checkById('apple-model', fixture)).status).toBe('skip');
    });
  });

  describe('lan checks', () => {
    it('fails when the metro config has no token route', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/metro.config.js`] = `const { getDefaultConfig } = require('expo/metro-config');\nconst config = getDefaultConfig(__dirname);\nmodule.exports = config;\n`;
      const check = await checkById('metro-token', fixture, { lan: true });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('init --lan');
    });

    it('says it cannot tell when metro.config.js cannot be parsed', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/metro.config.js`] = 'module.exports = (';
      const check = await checkById('metro-token', fixture, { lan: true });
      expect(check.status).toBe('unknown');
    });

    it('fails when .swipe-token is not ignored', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/.gitignore`] = 'node_modules\n';
      const check = await checkById('token-gitignore', fixture, { lan: true });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('.swipe-token');
    });
  });

  describe('remote checks', () => {
    it('fails when the URL scheme is missing', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/app.json`] = JSON.stringify({ expo: { name: 'Shop', slug: 'shop' } });
      const check = await checkById('scheme', fixture, { remote: true });
      expect(check.status).toBe('fail');
    });

    it('says it cannot tell when app.config.ts computes the scheme', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/app.json`] = JSON.stringify({ expo: { name: 'Shop', slug: 'shop' } });
      fixture.files[`${ROOT}/app.config.ts`] = 'export default { expo: {} };\n';
      const check = await checkById('scheme', fixture, { remote: true });
      expect(check.status).toBe('unknown');
      expect(check.detail).toContain('app.config.ts');
    });

    it('fails when expo-dev-client is not installed', async () => {
      const fixture = baseFixture();
      fixture.files[`${ROOT}/package.json`] = JSON.stringify({
        dependencies: { expo: '~58.1.4', 'react-native': '0.88.2' },
      });
      const check = await checkById('dev-client', fixture, { remote: true });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('expo install expo-dev-client');
    });

    it('fails when cloudflared is not on PATH', async () => {
      const fixture = baseFixture();
      fixture.executables = ['claude', 'nexus', 'gh'];
      const check = await checkById('cloudflared', fixture, { remote: true });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('brew install cloudflared');
    });

    it('points to the cloudflared packages on Linux', async () => {
      const fixture = baseFixture();
      fixture.executables = ['claude', 'nexus', 'gh'];
      fixture.platform = 'linux';
      const check = await checkById('cloudflared', fixture, { remote: true });
      expect(check.fix).toBe('Install it from https://pkg.cloudflare.com');
    });

    it('fails when Metro is not reachable', async () => {
      const fixture = baseFixture();
      fixture.probeMetro = async () => 'closed';
      const check = await checkById('metro', fixture, { remote: true });
      expect(check.status).toBe('fail');
      expect(check.detail).toContain('Metro is not listening');
      expect(check.fix).toContain('expo start');
    });

    it('fails and reports something else listening when a non-Metro server answers', async () => {
      const fixture = baseFixture();
      fixture.probeMetro = async () => 'other';
      const check = await checkById('metro', fixture, { remote: true });
      expect(check.status).toBe('fail');
      expect(check.detail).toBe('something else is listening on 8081');
      const custom = await checkById('metro', fixture, { remote: true, metroPort: 9999 });
      expect(custom.detail).toBe('something else is listening on 9999');
    });
  });

  describe('pr checks', () => {
    it('fails when gh is not on PATH', async () => {
      const fixture = baseFixture();
      fixture.executables = ['claude', 'nexus', 'cloudflared'];
      const check = await checkById('gh', fixture, { pr: true });
      expect(check.status).toBe('fail');
    });

    it('fails when gh is not authenticated', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'gh' && args[0] === 'auth'
          ? { code: 1, stdout: '', stderr: 'not logged in' }
          : defaultRun(cmd, args);
      const check = await checkById('gh', fixture, { pr: true });
      expect(check.status).toBe('fail');
      expect(check.fix).toContain('gh auth login');
    });

    it('fails when there is no git remote', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'git' && args[0] === 'remote' && args.length === 1
          ? { code: 0, stdout: '', stderr: '' }
          : defaultRun(cmd, args);
      const check = await checkById('push-remote', fixture, { pr: true });
      expect(check.status).toBe('fail');
    });

    it('fails when the remote is not reachable', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'git' && args[0] === 'ls-remote'
          ? { code: 128, stdout: '', stderr: 'Could not read from remote repository' }
          : defaultRun(cmd, args);
      const check = await checkById('push-remote', fixture, { pr: true });
      expect(check.status).toBe('fail');
    });

    it('says the folder is not in a git repository when it is not', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'git' ? { code: 128, stdout: '', stderr: 'fatal: not a git repository' } : defaultRun(cmd, args);
      expect(await checkById('push-remote', fixture, { pr: true })).toMatchObject({
        status: 'fail',
        detail: 'the app folder is not inside a git repository',
        fix: 'git init (or move the app inside your git repository)',
      });
    });

    it('says it cannot tell when the repository has no commits', async () => {
      const fixture = baseFixture();
      fixture.run = (cmd, args) =>
        cmd === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD'
          ? { code: 128, stdout: '', stderr: 'unknown revision' }
          : defaultRun(cmd, args);
      const check = await checkById('push-remote', fixture, { pr: true });
      expect(check.status).toBe('unknown');
    });
  });
});

describe('Mobbin check', () => {
  it('mobbin check is N/A unless --mobbin, fails with login fix when not connected, passes with a token file', async () => {
    const off = await checkById('mobbin', baseFixture());
    expect(off.status).toBe('skip');
    expect(off.detail).toBe('not applicable (requires --mobbin)');

    const missing = baseFixture();
    delete missing.files[MOBBIN_TOKEN_PATH];
    const notConnected = await checkById('mobbin', missing, { mobbin: true });
    expect(notConnected).toMatchObject({
      status: 'fail',
      detail: 'Mobbin is not connected',
      fix: 'npx expo-swipe mobbin login',
      modes: ['mobbin'],
    });

    const connected = await checkById('mobbin', baseFixture(), { mobbin: true });
    expect(connected.status).toBe('pass');
    expect(connected.detail).toBe(`connected (${MOBBIN_TOKEN_PATH})`);
    expect(JSON.stringify(connected)).not.toContain(MOBBIN_ACCESS_TOKEN);
  });

  it('fails when the token file is unreadable JSON or has no access token', async () => {
    const cases: Array<{ name: string; content: string }> = [
      { name: 'invalid JSON', content: '{not json' },
      { name: 'empty access token', content: JSON.stringify({ ...JSON.parse(MOBBIN_TOKENS), accessToken: '' }) },
      { name: 'missing access token', content: JSON.stringify({ refreshToken: 'r' }) },
      { name: 'non-object JSON', content: '"token"' },
    ];
    for (const { name, content } of cases) {
      const fixture = baseFixture();
      fixture.files[MOBBIN_TOKEN_PATH] = content;
      const check = await checkById('mobbin', fixture, { mobbin: true });
      expect({ name, status: check.status, detail: check.detail }).toEqual({
        name,
        status: 'fail',
        detail: 'Mobbin is not connected',
      });
    }
  });

  it('reads the default token path under the home folder when SWIPE_MOBBIN_TOKEN_FILE is unset', async () => {
    const fixture = baseFixture();
    const defaultPath = join(homedir(), '.swipe', 'mobbin.json');
    fixture.env = { PATH: '/bin' };
    delete fixture.files[MOBBIN_TOKEN_PATH];
    fixture.files[defaultPath] = MOBBIN_TOKENS;
    const check = await checkById('mobbin', fixture, { mobbin: true });
    expect(check.status).toBe('pass');
    expect(check.detail).toBe(`connected (${defaultPath})`);
  });
});

describe('negative control', () => {
  const cases: Array<{
    id: string;
    mutate: (f: Fixture) => void;
    opts?: Partial<DoctorOptions>;
    expected?: string[];
  }> = [
    {
      id: 'package',
      mutate: (f) => delete f.files[`${ROOT}/node_modules/expo-swipe/package.json`],
      expected: ['package', 'babel'],
    },
    { id: 'babel', mutate: (f) => delete f.files[`${ROOT}/babel.config.js`] },
    { id: 'provider', mutate: (f) => delete f.files[`${ROOT}/App.tsx`] },
    {
      id: 'git',
      mutate: (f) => {
        f.run = (cmd, args) =>
          cmd === 'git' && args[0] === 'rev-parse'
            ? { code: 128, stdout: '', stderr: 'no' }
            : defaultRun(cmd, args);
      },
    },
    { id: 'claude', mutate: (f) => { f.executables = f.executables.filter((e) => e !== 'claude'); } },
    { id: 'nexus', opts: { model: 'auto' }, mutate: (f) => { f.executables = f.executables.filter((e) => e !== 'nexus'); } },
    { id: 'metro-token', opts: { lan: true }, mutate: (f) => { f.files[`${ROOT}/metro.config.js`] = 'module.exports = {};\n'; } },
    { id: 'token-gitignore', opts: { lan: true }, mutate: (f) => { f.files[`${ROOT}/.gitignore`] = 'node_modules\n'; } },
    { id: 'scheme', opts: { remote: true }, mutate: (f) => { f.files[`${ROOT}/app.json`] = '{"expo":{"slug":"shop"}}'; } },
    {
      id: 'dev-client',
      opts: { remote: true },
      mutate: (f) => {
        f.files[`${ROOT}/package.json`] = JSON.stringify({ dependencies: { expo: '~58.1.4', 'expo-ai': '^0.3.0' } });
      },
    },
    { id: 'cloudflared', opts: { remote: true }, mutate: (f) => { f.executables = f.executables.filter((e) => e !== 'cloudflared'); } },
    { id: 'metro', opts: { remote: true }, mutate: (f) => { f.probeMetro = async () => 'closed'; } },
    { id: 'gh', opts: { pr: true }, mutate: (f) => { f.executables = f.executables.filter((e) => e !== 'gh'); } },
    {
      id: 'push-remote',
      opts: { pr: true },
      mutate: (f) => {
        f.run = (cmd, args) =>
          cmd === 'git' && args[0] === 'ls-remote'
            ? { code: 128, stdout: '', stderr: 'no' }
            : defaultRun(cmd, args);
      },
    },
    { id: 'mobbin', opts: { mobbin: true }, mutate: (f) => delete f.files[MOBBIN_TOKEN_PATH] },
  ];

  for (const testCase of cases) {
    it(`missing ${testCase.id} fails exactly that check`, async () => {
      const fixture = baseFixture();
      testCase.mutate(fixture);
      const report = await runDoctor(options(testCase.opts), makeDeps(fixture));
      expect(report.ok).toBe(false);
      const failed = report.checks.filter((c) => c.status === 'fail' || c.status === 'unknown');
      expect(failed.map((c) => c.id)).toEqual(testCase.expected ?? [testCase.id]);
    });
  }
});

describe('formatDoctorReport', () => {
  it('prints one line per check and the fix for failures', async () => {
    const fixture = baseFixture();
    fixture.files[`${ROOT}/babel.config.js`] = `module.exports = function () { return { presets: ['babel-preset-expo'] }; };\n`;
    const report = await runDoctor(options({ lan: true }), makeDeps(fixture));
    const text = formatDoctorReport(report).join('\n');
    expect(text).toContain('FAIL  Babel plugin');
    expect(text).toContain('fix:');
    expect(text).toContain('N/A');
    expect(text).toContain('PASS  git repository');
    expect(text).not.toContain('\n\n');
  });

  it('says could not tell for unknown checks', async () => {
    const fixture = baseFixture();
    fixture.files[`${ROOT}/App.tsx`] = 'export default function App( {';
    const report = await runDoctor(options(), makeDeps(fixture));
    const text = formatDoctorReport(report).join('\n');
    expect(text).toContain('could not tell');
  });
});

describe('runModeChecks', () => {
  it('only runs the checks for the modes that are on', async () => {
    const fixture = baseFixture();
    fixture.files[`${ROOT}/metro.config.js`] = 'module.exports = {};\n';
    const checks = await runModeChecks(options({ lan: true }), makeDeps(fixture));
    expect(checks.map((c) => c.id).sort()).toEqual(['metro-token', 'token-gitignore']);
    const metro = checks.find((c) => c.id === 'metro-token')!;
    expect(metro.status).toBe('fail');
    expect(formatFixLine(metro)).toBe(
      `[swipe] Metro /swipe-token route: metro.config.js has no /swipe-token route. Fix: npx expo-swipe init --lan --write`,
    );
  });

  it('runs the Mobbin check when Mobbin is on', async () => {
    const fixture = baseFixture();
    delete fixture.files[MOBBIN_TOKEN_PATH];
    const checks = await runModeChecks(options({ mobbin: true }), makeDeps(fixture));
    expect(checks.map((c) => c.id)).toEqual(['mobbin']);
    expect(formatFixLine(checks[0])).toBe(
      '[swipe] Mobbin connection: Mobbin is not connected. Fix: npx expo-swipe mobbin login',
    );
  });

  it('returns no checks when no mode is on', async () => {
    expect(await runModeChecks(options(), makeDeps(baseFixture()))).toEqual([]);
  });
});

describe('package resolution in a workspace', () => {
  it('finds expo-swipe in a parent node_modules folder', async () => {
    const fixture = baseFixture();
    delete fixture.files[`${ROOT}/node_modules/expo-swipe/package.json`];
    fixture.files[`/node_modules/expo-swipe/package.json`] = JSON.stringify({ version: '0.5.0' });
    const check = await checkById('package', fixture);
    expect(check.status).toBe('pass');
  });
});
