import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeInitDeps, planInit, runInit, type InitDeps, type InitOptions } from './init';
import type { MetroProbeStatus } from './doctor';
import type { Runner, RunnerResult } from './prMode';

const ROOT = '/app';

const APP_TSX = `import { Text, View } from 'react-native';

export default function App() {
  return (
    <View>
      <Text>Hello</Text>
    </View>
  );
}
`;

const BABEL_EXPO = `module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
  };
};
`;

const METRO_SIMPLE = `const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

module.exports = config;
`;

type Fixture = {
  platform?: NodeJS.Platform;
  files: Record<string, string>;
  dirs: string[];
  executables: string[];
  run?: (cmd: string, args: string[]) => RunnerResult | Promise<RunnerResult>;
  probeMetro?: (port: number) => Promise<MetroProbeStatus>;
  written: Record<string, string>;
};

function defaultRun(cmd: string, args: string[]): RunnerResult {
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return ok('true\n');
  if (cmd === 'git' && args[0] === 'status') return ok('');
  if (cmd === 'git' && args[0] === 'remote' && args.length === 1) return ok('origin\n');
  if (cmd === 'git' && args[0] === 'symbolic-ref') return ok('main\n');
  if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') return ok('abc123\n');
  if (cmd === 'git' && args[0] === 'ls-remote') return ok('');
  if (cmd === 'nexus') return ok('Connection: on\nProvider: Fireworks\nModel: auto\n');
  if (cmd === 'gh' && args[0] === 'auth') return ok('Logged in\n');
  return { code: 127, stdout: '', stderr: `unexpected ${cmd} ${args.join(' ')}` };
}

function fixture(overrides: Partial<Fixture> = {}): Fixture {
  return {
    files: {
      [`${ROOT}/package.json`]: JSON.stringify({
        dependencies: { expo: '~58.1.4', 'react-native': '0.88.2', 'expo-ai': '^0.3.0' },
      }),
      [`${ROOT}/node_modules/expo-swipe/package.json`]: JSON.stringify({ version: '0.5.0' }),
      [`${ROOT}/node_modules/expo/package.json`]: JSON.stringify({ name: 'expo', version: '58.1.4' }),
      [`${ROOT}/node_modules/expo/node_modules/babel-preset-expo/package.json`]: JSON.stringify({
        name: 'babel-preset-expo',
        version: '15.0.0',
      }),
      [`${ROOT}/App.tsx`]: APP_TSX,
      [`${ROOT}/babel.config.js`]: BABEL_EXPO,
      [`${ROOT}/app.json`]: JSON.stringify({ expo: { name: 'Shop', slug: 'shop' } }, null, 2),
      [`${ROOT}/metro.config.js`]: METRO_SIMPLE,
      [`${ROOT}/.gitignore`]: 'node_modules\n',
    },
    dirs: [],
    executables: ['claude', 'nexus', 'cloudflared', 'gh'],
    run: defaultRun,
    probeMetro: async () => 'metro',
    written: {},
    ...overrides,
  };
}

function fixtureResolveModule(f: Fixture) {
  const exists = (path: string) =>
    path in f.files || f.dirs.includes(path) || Object.keys(f.files).some((key) => key.startsWith(`${path}/`));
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

function makeDeps(f: Fixture): InitDeps {
  const run: Runner = async (cmd, args) => {
    if (f.run) return f.run(cmd, args);
    return { code: 127, stdout: '', stderr: 'no runner' };
  };
  return {
    readFile: (path) => f.files[path] ?? null,
    exists: (path) => path in f.files || f.dirs.includes(path),
    listDir: (path) => {
      const prefix = `${path}/`;
      const names = new Set<string>();
      for (const key of Object.keys(f.files)) {
        if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split('/')[0]);
      }
      return [...names];
    },
    platform: f.platform ?? 'darwin',
    isExecutable: (file) => f.executables.some((name) => file.endsWith(`/${name}`)),
    env: { PATH: '/bin' },
    run,
    probeMetro: f.probeMetro ?? (async () => 'metro'),
    resolveModule: fixtureResolveModule(f),
    writeFile: (path, content) => {
      f.files[path] = content;
      f.written[path] = content;
    },
  };
}

function options(overrides: Partial<InitOptions> = {}): InitOptions {
  return {
    root: ROOT,
    version: '0.5.0',
    lan: false,
    remote: false,
    pr: false,
    write: false,
    force: false,
    ...overrides,
  };
}

describe('planInit', () => {
  it('plans the local setup: babel plugin and SwipeProvider behind __DEV__', async () => {
    const f = fixture();
    const plan = await planInit(options(), makeDeps(f));
    expect(plan.changes.map((c) => c.file).sort()).toEqual(['App.tsx', 'babel.config.js']);
    const app = plan.changes.find((c) => c.file === 'App.tsx')!;
    expect(app.diff).toContain("+const SwipeRoot = __DEV__ ? require('expo-swipe/expo').SwipeProvider : Fragment;");
    expect(app.after).toContain('<SwipeRoot>');
    const babel = plan.changes.find((c) => c.file === 'babel.config.js')!;
    expect(babel.diff).toContain("+const swipePluginModule = require('expo-swipe/babel');");
    expect(plan.installCommands).toEqual([]);
    expect(plan.manual).toEqual([]);
  });

  it('creates babel.config.js when an Expo app has none', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/babel.config.js`];
    const plan = await planInit(options(), makeDeps(f));
    const babel = plan.changes.find((c) => c.file === 'babel.config.js')!;
    expect(babel.before).toBeNull();
    expect(babel.diff).toContain('--- /dev/null');
    expect(babel.after).toContain('babel-preset-expo');
  });

  it('edits babel.config.cjs and leaves .babelrc to the developer', async () => {
    const cjs = fixture();
    cjs.files[`${ROOT}/babel.config.cjs`] = cjs.files[`${ROOT}/babel.config.js`];
    delete cjs.files[`${ROOT}/babel.config.js`];
    const cjsPlan = await planInit(options(), makeDeps(cjs));
    expect(cjsPlan.changes.some((c) => c.file === 'babel.config.cjs')).toBe(true);

    const rc = fixture();
    rc.files[`${ROOT}/.babelrc`] = '{"presets":["babel-preset-expo"]}';
    delete rc.files[`${ROOT}/babel.config.js`];
    const rcPlan = await planInit(options(), makeDeps(rc));
    expect(rcPlan.changes.some((c) => c.file === '.babelrc')).toBe(false);
    expect(rcPlan.manual.some((m) => m.file === '.babelrc')).toBe(true);
  });

  it('leaves an unknown root component shape to the developer', async () => {
    const f = fixture();
    f.files[`${ROOT}/App.tsx`] = `export default function App() {\n  if (Math.random() > 0.5) return <View />;\n  return <Text />;\n}\n`;
    const plan = await planInit(options(), makeDeps(f));
    expect(plan.changes.some((c) => c.file === 'App.tsx')).toBe(false);
    expect(plan.manual.some((m) => m.file === 'App.tsx')).toBe(true);
  });

  it('edits the Expo Router root layout when present', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/App.tsx`];
    f.files[`${ROOT}/src/app/_layout.tsx`] = `import { Stack } from 'expo-router';\n\nexport default function RootLayout() {\n  return <Stack />;\n}\n`;
    const plan = await planInit(options(), makeDeps(f));
    expect(plan.changes.some((c) => c.file === 'src/app/_layout.tsx')).toBe(true);
  });

  it('with --lan adds the metro token route and ignores .swipe-token', async () => {
    const f = fixture();
    const plan = await planInit(options({ lan: true }), makeDeps(f));
    expect(plan.changes.map((c) => c.file)).toContain('metro.config.js');
    expect(plan.changes.map((c) => c.file)).toContain('.gitignore');
    expect(plan.changes.find((c) => c.file === '.gitignore')!.after).toBe('node_modules\n.swipe-token\n');
  });

  it('with --lan creates metro.config.js for an Expo app that has none', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/metro.config.js`];
    const plan = await planInit(options({ lan: true }), makeDeps(f));
    const metro = plan.changes.find((c) => c.file === 'metro.config.js')!;
    expect(metro.before).toBeNull();
    expect(metro.after).toContain("url === '/swipe-token'");
  });

  it('with --remote adds the URL scheme and prints install commands', async () => {
    const f = fixture();
    f.executables = ['claude', 'nexus'];
    const plan = await planInit(options({ remote: true }), makeDeps(f));
    const app = plan.changes.find((c) => c.file === 'app.json')!;
    expect(app.after).toContain('"scheme": "shop"');
    expect(plan.changes.map((c) => c.file)).toContain('.gitignore');
    expect(plan.installCommands).toContain('npx expo install expo-dev-client');
    expect(plan.installCommands).toContain('brew install cloudflared');
  });

  it('with --remote leaves app.config.ts and an existing Info.plist to the developer', async () => {
    const f = fixture();
    f.files[`${ROOT}/app.config.ts`] = 'export default { expo: {} };\n';
    const plan = await planInit(options({ remote: true }), makeDeps(f));
    expect(plan.changes.some((c) => c.file === 'app.json')).toBe(false);
    expect(plan.manual.some((m) => m.file === 'app.config.ts')).toBe(true);

    const bare = fixture();
    delete bare.files[`${ROOT}/package.json`];
    bare.files[`${ROOT}/package.json`] = JSON.stringify({ dependencies: { 'react-native': '0.88.2' } });
    bare.files[`${ROOT}/App.tsx`] = APP_TSX;
    const barePlan = await planInit(options({ remote: true }), makeDeps(bare));
    expect(barePlan.manual.some((m) => m.file.includes('Info.plist'))).toBe(true);
  });

  it('prints install commands for a missing package and missing gh auth', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/node_modules/expo-swipe/package.json`];
    f.executables = ['claude', 'nexus', 'cloudflared'];
    const plan = await planInit(options({ pr: true }), makeDeps(f));
    expect(plan.installCommands).toContain('npm install --save-dev expo-swipe');
    expect(plan.installCommands).toContain('brew install gh');
  });

  it('on Linux points to install pages instead of Homebrew', async () => {
    const f = fixture();
    f.executables = ['claude', 'nexus'];
    f.platform = 'linux';
    const plan = await planInit(options({ remote: true, pr: true }), makeDeps(f));
    expect(plan.installCommands.join('\n')).not.toContain('brew');
    expect(plan.manual).toContainEqual({ file: 'cloudflared', message: 'Install it from https://pkg.cloudflare.com' });
    expect(plan.manual).toContainEqual({
      file: 'gh',
      message: "Install it from https://github.com/cli/cli/blob/trunk/docs/install_linux.md, then run 'gh auth login'",
    });
  });

  it('leaves an ESM metro config to the developer', async () => {
    const f = fixture();
    f.files[`${ROOT}/metro.config.js`] = `import { getDefaultConfig } from 'expo/metro-config';\nconst config = getDefaultConfig(import.meta.url);\nexport default config;\n`;
    const plan = await planInit(options({ lan: true }), makeDeps(f));
    expect(plan.changes.some((c) => c.file === 'metro.config.js')).toBe(false);
    expect(plan.manual.some((m) => m.file === 'metro.config.js')).toBe(true);
  });

  it('fixes an existing babel.config.js whose preset only resolves through expo', async () => {
    const f = fixture();
    const plan = await planInit(options(), makeDeps(f));
    const babel = plan.changes.find((c) => c.file === 'babel.config.js')!;
    expect(babel.after).toContain("require.resolve('babel-preset-expo'");
    expect(babel.after).toContain('presets: [expoPreset],');
    const deps = makeDeps(f);
    const result = await runInit(options({ write: true }), deps);
    expect(result.doctor.checks.find((c) => c.id === 'babel')!.status).toBe('pass');
  });

  it('prints a manual step instead of writing a Babel config whose preset cannot be resolved', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/node_modules/expo/node_modules/babel-preset-expo/package.json`];
    const deps = makeDeps(f);
    const result = await runInit(options({ write: true }), deps);
    expect(f.written[`${ROOT}/babel.config.js`]).toBeUndefined();
    expect(result.plan.manual.some((m) => m.file === 'babel.config.js' && m.message.includes('babel-preset-expo'))).toBe(true);
    expect(result.doctor.checks.find((c) => c.id === 'babel')!.status).toBe('fail');
  });

  it('plans no changes when everything is already set up', async () => {
    const f = fixture();
    const deps = makeDeps(f);
    const first = await runInit(options({ write: true, lan: true, remote: true, pr: true }), deps);
    expect(first.conflicts).toEqual([]);
    expect(first.written.length).toBeGreaterThan(0);
    const second = await planInit(options({ lan: true, remote: true, pr: true }), deps);
    expect(second.changes).toEqual([]);
    expect(second.manual).toEqual([]);
  });
});

describe('runInit', () => {
  it('dry run writes nothing', async () => {
    const f = fixture();
    const deps = makeDeps(f);
    const result = await runInit(options(), deps);
    expect(result.written).toEqual([]);
    expect(Object.keys(f.written)).toEqual([]);
    expect(result.doctor.checks.find((c) => c.id === 'babel')!.status).toBe('fail');
  });

  it('writes changes and then reports doctor passing', async () => {
    const f = fixture();
    const deps = makeDeps(f);
    const result = await runInit(options({ write: true }), deps);
    expect(result.written.sort()).toEqual(['App.tsx', 'babel.config.js']);
    expect(result.doctor.ok).toBe(true);
  });

  it('refuses to write when a target file has uncommitted changes, unless --force', async () => {
    const f = fixture();
    f.run = (cmd, args) => {
      if (cmd === 'git' && args[0] === 'status' && args.includes('App.tsx')) {
        return { code: 0, stdout: ' M App.tsx\n', stderr: '' };
      }
      return defaultRun(cmd, args);
    };
    const deps = makeDeps(f);
    const refused = await runInit(options({ write: true }), deps);
    expect(refused.conflicts).toEqual(['App.tsx']);
    expect(refused.written).toEqual([]);
    expect(f.files[`${ROOT}/App.tsx`]).toBe(APP_TSX);

    const forced = await runInit(options({ write: true, force: true }), deps);
    expect(forced.written.sort()).toEqual(['App.tsx', 'babel.config.js']);
    expect(forced.conflicts).toEqual([]);
  });
});

describe('init entry selection', () => {
  it('uses the main entry in an Expo app without expo-ai installed', async () => {
    const f = fixture();
    f.files[`${ROOT}/package.json`] = JSON.stringify({
      dependencies: { expo: '~58.1.4', 'react-native': '0.88.2' },
    });
    const plan = await planInit(options(), makeDeps(f));
    const app = plan.changes.find((c) => c.file === 'App.tsx')!;
    expect(app.after).toContain("__DEV__ ? require('expo-swipe').SwipeProvider : Fragment;");
    expect(app.after).not.toContain('expo-swipe/expo');
  });
});

describe('runInit when a write fails', () => {
  const failOn = (f: Fixture, file: string): InitDeps => {
    const deps = makeDeps(f);
    return {
      ...deps,
      writeFile: (path, content) => {
        if (path === `${ROOT}/${file}`) throw Object.assign(new Error(`EACCES: ${file}`), { code: 'EACCES' });
        return deps.writeFile(path, content);
      },
      removeFile: (path) => {
        delete f.files[path];
      },
    };
  };

  it('puts back the files it had already edited and keeps the error code', async () => {
    const f = fixture();
    const original = { ...f.files };
    const error = await runInit(options({ write: true }), failOn(f, 'App.tsx')).catch((e) => e);
    expect(error).toMatchObject({ code: 'EACCES', message: 'EACCES: App.tsx' });
    expect(f.files).toEqual(original);
  });

  it('names an edited file it could not put back', async () => {
    const f = fixture();
    const deps = failOn(f, 'App.tsx');
    const write = deps.writeFile;
    deps.writeFile = (path, content) => {
      if (content === BABEL_EXPO) throw new Error('disk full');
      return write(path, content);
    };
    await expect(runInit(options({ write: true }), deps)).rejects.toThrow(
      `EACCES: App.tsx. Could not undo: ${ROOT}/babel.config.js: disk full`,
    );
  });

  it('removes the files it had already created', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/babel.config.js`];
    const original = { ...f.files };
    await expect(runInit(options({ write: true }), failOn(f, 'App.tsx'))).rejects.toThrow('EACCES: App.tsx');
    expect(f.files).toEqual(original);
  });
});

describe('an app whose package.json sets "type": "module"', () => {
  const packageJson = JSON.stringify({ type: 'module', dependencies: { expo: '~58.1.4', 'expo-ai': '^0.3.0' } });

  it('gets CommonJS configs under names Node loads as CommonJS', async () => {
    const f = fixture();
    f.files[`${ROOT}/package.json`] = packageJson;
    delete f.files[`${ROOT}/babel.config.js`];
    delete f.files[`${ROOT}/metro.config.js`];
    const { written, doctor } = await runInit(options({ lan: true, write: true }), makeDeps(f));
    expect(written.sort()).toEqual(['.gitignore', 'App.tsx', 'babel.config.cjs', 'metro.config.cjs']);
    expect(doctor.ok).toBe(true);
    expect((await planInit(options({ lan: true }), makeDeps(f))).changes).toEqual([]);
  });

  it('names the same file in the manual step when the preset cannot be resolved', async () => {
    const f = fixture();
    f.files[`${ROOT}/package.json`] = packageJson;
    delete f.files[`${ROOT}/babel.config.js`];
    delete f.files[`${ROOT}/node_modules/expo/node_modules/babel-preset-expo/package.json`];
    const plan = await planInit(options(), makeDeps(f));
    expect(plan.manual.map((step) => step.file)).toEqual(['babel.config.cjs']);
  });
});

describe('a .gitignore that cannot be read', () => {
  it('is left to the developer instead of being replaced', async () => {
    const f = fixture();
    delete f.files[`${ROOT}/.gitignore`];
    f.dirs.push(`${ROOT}/.gitignore`);
    const plan = await planInit(options({ lan: true }), makeDeps(f));
    expect(plan.changes.map((change) => change.file)).not.toContain('.gitignore');
    expect(plan.manual).toEqual([
      { file: '.gitignore', message: 'Could not read .gitignore. Add .swipe-token to it manually.' },
    ]);
  });
});

describe('runInit on disk', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const nodeDeps = (): InitDeps => ({
    ...createNodeInitDeps(),
    env: { PATH: '' },
    run: async (cmd, args) => defaultRun(cmd, args),
    probeMetro: async () => 'metro',
    resolveModule: (name) => name,
  });

  function appFolder(): string {
    dir = mkdtempSync(join(tmpdir(), 'swipe-init-'));
    const root = join(dir, 'app');
    mkdirSync(root);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { expo: '~58.1.4' } }));
    writeFileSync(join(root, 'App.tsx'), APP_TSX);
    return root;
  }

  it('replaces each file in one step, so an interrupted write cannot truncate it', async () => {
    const root = appFolder();
    writeFileSync(join(root, 'babel.config.js'), BABEL_EXPO);
    const inode = statSync(join(root, 'App.tsx')).ino;
    const { written } = await runInit(options({ root, write: true }), nodeDeps());
    expect(written).toEqual(['babel.config.js', 'App.tsx']);
    expect(readdirSync(root).sort()).toEqual(['App.tsx', 'babel.config.js', 'package.json']);
    expect(readFileSync(join(root, 'App.tsx'), 'utf8')).toContain('<SwipeRoot>');
    expect(statSync(join(root, 'App.tsx')).ino).not.toBe(inode);
  });

  it('leaves a config that links outside the app folder to the developer', async () => {
    const root = appFolder();
    const shared = join(dir, 'babel.config.js');
    writeFileSync(shared, BABEL_EXPO);
    symlinkSync(shared, join(root, 'babel.config.js'));
    const { plan, written } = await runInit(options({ root, write: true }), nodeDeps());
    expect(readFileSync(shared, 'utf8')).toBe(BABEL_EXPO);
    expect(written).toEqual(['App.tsx']);
    expect(plan.manual).toEqual([
      { file: 'babel.config.js', message: expect.stringContaining(`links to a file outside ${root}`) },
    ]);
  });
});
