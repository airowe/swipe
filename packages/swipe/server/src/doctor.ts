import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { claudeLogin } from './claudeLogin';
import { executableFile, findOnPath } from './cliArgs';
import { brewCommand, installAdvice } from './installAdvice';
import { APPLE_MODEL, NEXUS_MODEL, nexusConnection } from './model';
import { analyzeBabelConfig, checkBabelModules } from './babelConfig';
import { satisfiesVersion } from './versionRange';
import { analyzeMetroConfig } from './metroConfig';
import { analyzeScheme } from './appConfig';
import { analyzeRootComponent, findRootComponent } from './rootComponent';
import { spawnRunner, type Runner, type RunnerResult } from './prMode';
import { probeMetroStatus, type MetroProbeStatus } from './remote';
import { defaultMobbinTokenPath } from './mobbinAuth';

export type { MetroProbeStatus } from './remote';

export type DoctorMode = 'lan' | 'remote' | 'pr' | 'mobbin';
export type CheckStatus = 'pass' | 'fail' | 'skip' | 'unknown';

export type CheckResult = {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
  modes: DoctorMode[];
};

export type DoctorOptions = {
  root: string;
  version: string;
  lan: boolean;
  remote: boolean;
  pr: boolean;
  mobbin: boolean;
  model?: string;
  metroPort?: number;
};

export type DoctorDeps = {
  readFile: (path: string) => string | null;
  exists: (path: string) => boolean;
  listDir: (path: string) => string[] | null;
  isExecutable: (file: string) => boolean;
  env: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  run: Runner;
  probeMetro: (port: number) => Promise<MetroProbeStatus>;
  resolveModule: (name: string, fromDir: string) => string | null;
};

export type DoctorReport = {
  ok: boolean;
  root: string;
  version: string;
  checks: CheckResult[];
};

export function resolveNodeModule(name: string, fromDir: string): string | null {
  try {
    return createRequire(join(fromDir, 'package.json')).resolve(name);
  } catch {
    return null;
  }
}

export function createNodeDoctorDeps(): DoctorDeps {
  return {
    readFile: (path) => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return null;
      }
    },
    exists: (path) => existsSync(path),
    listDir: (path) => {
      try {
        return readdirSync(path);
      } catch {
        return null;
      }
    },
    isExecutable: executableFile,
    env: process.env,
    run: spawnRunner,
    probeMetro: (port) => probeMetroStatus(port),
    resolveModule: resolveNodeModule,
  };
}

const NEXUS_STATUS_TIMEOUT_MS = 10_000;

type CheckContext = {
  options: DoctorOptions;
  deps: DoctorDeps;
};

export const BABEL_FILES = [
  'babel.config.js',
  'babel.config.cjs',
  'babel.config.mjs',
  'babel.config.ts',
  'babel.config.json',
  '.babelrc',
  '.babelrc.js',
  '.babelrc.cjs',
  '.babelrc.json',
];

export const METRO_FILES = ['metro.config.js', 'metro.config.cjs', 'metro.config.mjs', 'metro.config.ts'];

function readPackageJson(ctx: CheckContext): { parsed: any } | null {
  const raw = ctx.deps.readFile(join(ctx.options.root, 'package.json'));
  if (raw === null) return null;
  try {
    return { parsed: JSON.parse(raw) };
  } catch {
    return null;
  }
}

export function dependencyNames(parsed: any): Set<string> {
  const names = new Set<string>();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const value = parsed?.[field];
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) names.add(key);
    }
  }
  return names;
}

function appIsExpo(ctx: CheckContext): boolean {
  const pkg = readPackageJson(ctx);
  return pkg ? dependencyNames(pkg.parsed).has('expo') : false;
}

function appHasExpoAi(ctx: CheckContext): boolean {
  const pkg = readPackageJson(ctx);
  if (pkg && dependencyNames(pkg.parsed).has('expo-ai')) return true;
  return findInstalledPackage(ctx.options.root, 'expo-ai', ctx.deps) !== null;
}

function appHasRouter(ctx: CheckContext): boolean {
  const pkg = readPackageJson(ctx);
  if (pkg && dependencyNames(pkg.parsed).has('expo-router')) return true;
  return (
    ctx.deps.exists(join(ctx.options.root, 'app')) ||
    ctx.deps.exists(join(ctx.options.root, 'src', 'app')) ||
    ctx.deps.exists(join(ctx.options.root, 'app', '_layout.tsx')) ||
    ctx.deps.exists(join(ctx.options.root, 'src', 'app', '_layout.tsx'))
  );
}

type CheckOutcome = Pick<CheckResult, 'status' | 'detail' | 'fix'>;

function makeCheck(
  id: string,
  title: string,
  modes: DoctorMode[],
  result: CheckOutcome,
): CheckResult {
  return { id, title, modes, ...result };
}


export function findInstalledPackage(
  root: string,
  name: string,
  deps: Pick<DoctorDeps, 'exists' | 'readFile'>,
): { path: string; source: string | null } | null {
  let dir = root;
  for (;;) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (deps.exists(candidate)) return { path: candidate, source: deps.readFile(candidate) };
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function declaredExpoSwipeSpec(parsed: any): string | null {
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const value = parsed?.[field]?.['expo-swipe'];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function checkPackage(ctx: CheckContext): CheckResult {
  const installedPackage = findInstalledPackage(ctx.options.root, 'expo-swipe', ctx.deps);
  const manifest = installedPackage?.source ?? null;
  if (manifest === null) {
    return makeCheck('package', 'expo-swipe installed', [], {
      status: 'fail',
      detail: 'expo-swipe is not installed in this app',
      fix: 'npm install --save-dev expo-swipe',
    });
  }
  let installed: string | undefined;
  try {
    const parsed = JSON.parse(manifest);
    installed = typeof parsed.version === 'string' ? parsed.version : undefined;
  } catch {
    return makeCheck('package', 'expo-swipe installed', [], {
      status: 'unknown',
      detail: 'could not read node_modules/expo-swipe/package.json',
    });
  }
  if (!installed) {
    return makeCheck('package', 'expo-swipe installed', [], {
      status: 'unknown',
      detail: 'node_modules/expo-swipe/package.json has no version',
    });
  }
  const pkg = readPackageJson(ctx);
  const declared = pkg ? declaredExpoSwipeSpec(pkg.parsed) : null;
  if (declared !== null) {
    const satisfied = satisfiesVersion(installed, declared);
    if (satisfied === false) {
      return makeCheck('package', 'expo-swipe installed', [], {
        status: 'fail',
        detail: `node_modules has ${installed} but package.json expects "${declared}"`,
        fix: 'npm install',
      });
    }
    if (satisfied === true && installed === ctx.options.version) {
      return makeCheck('package', 'expo-swipe installed', [], {
        status: 'pass',
        detail: `node_modules ${installed} matches package.json "${declared}"`,
      });
    }
  }
  if (installed !== ctx.options.version) {
    return makeCheck('package', 'expo-swipe installed', [], {
      status: 'fail',
      detail: `node_modules has ${installed} but the CLI is ${ctx.options.version}`,
      fix: `npm install --save-dev expo-swipe@${ctx.options.version}`,
    });
  }
  return makeCheck('package', 'expo-swipe installed', [], {
    status: 'pass',
    detail: `node_modules ${installed} matches CLI ${ctx.options.version}`,
  });
}

function findFirstExisting(ctx: CheckContext, candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (ctx.deps.exists(join(ctx.options.root, candidate))) return candidate;
  }
  return null;
}

function checkBabel(ctx: CheckContext): CheckResult {
  const file = findFirstExisting(ctx, BABEL_FILES);
  if (!file) {
    return makeCheck('babel', 'Babel plugin', [], {
      status: 'fail',
      detail: 'no Babel config found',
      fix: 'npx expo-swipe init --write',
    });
  }
  const source = ctx.deps.readFile(join(ctx.options.root, file));
  if (source === null) {
    return makeCheck('babel', 'Babel plugin', [], {
      status: 'unknown',
      detail: `could not read ${file}`,
    });
  }
  const analysis = analyzeBabelConfig(source, file);
  if (analysis.status === 'present') {
    const modules = checkBabelModules(source, file, ctx.deps.resolveModule, ctx.options.root);
    if (modules.status === 'unresolved') {
      return makeCheck('babel', 'Babel plugin', [], {
        status: 'fail',
        detail: `${file} cannot resolve ${modules.modules.join(', ')} from the app folder`,
        fix: 'npx expo-swipe init --write (or resolve the preset through expo as shown in docs/USING-IN-YOUR-APP.md step 2)',
      });
    }
    if (modules.status === 'unknown') {
      return makeCheck('babel', 'Babel plugin', [], {
        status: 'unknown',
        detail: modules.reason,
      });
    }
    return makeCheck('babel', 'Babel plugin', [], { status: 'pass', detail: file });
  }
  if (analysis.status === 'unknown') {
    return makeCheck('babel', 'Babel plugin', [], {
      status: 'unknown',
      detail: analysis.reason,
    });
  }
  return makeCheck('babel', 'Babel plugin', [], {
    status: 'fail',
    detail: `${file} does not load expo-swipe/babel`,
    fix: 'npx expo-swipe init --write',
  });
}

function checkProvider(ctx: CheckContext): CheckResult {
  const file = findRootComponent(
    ctx.options.root,
    (path) => ctx.deps.exists(path),
    appHasRouter(ctx),
  );
  if (!file) {
    return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
      status: 'unknown',
      detail:
        'could not find a root component (looked for src/app/_layout.tsx, app/_layout.tsx, App.tsx)',
    });
  }
  const source = ctx.deps.readFile(join(ctx.options.root, file));
  if (source === null) {
    return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
      status: 'unknown',
      detail: `could not read ${file}`,
    });
  }
  const isExpo = appIsExpo(ctx);
  const analysis = analyzeRootComponent({ source, file, isExpo, hasExpoAi: appHasExpoAi(ctx) });
  if (analysis.status === 'present') {
    return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
      status: 'pass',
      detail: file,
    });
  }
  if (analysis.status === 'unknown') {
    return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
      status: 'unknown',
      detail: analysis.reason,
    });
  }
  if (analysis.status === 'missing') {
    return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
      status: 'fail',
      detail: `SwipeProvider is not mounted in ${file}`,
      fix: 'npx expo-swipe init --write',
    });
  }
  if (analysis.status === 'unguarded') {
    return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
      status: 'fail',
      detail: `SwipeProvider in ${file} is not guarded by __DEV__`,
      fix: `Wrap the root JSX in ${file} as: __DEV__ ? <SwipeProvider>…</SwipeProvider> : … (or run npx expo-swipe init --write after removing the unguarded provider)`,
    });
  }
  return makeCheck('provider', 'SwipeProvider behind __DEV__', [], {
    status: 'fail',
    detail: `${file} imports SwipeProvider from '${analysis.entry}' but this app needs '${analysis.expected}'`,
    fix: isExpo
      ? `Change the import in ${file} to '${analysis.expected}' (or run npx expo install expo-ai)`
      : `Change the import in ${file} to '${analysis.expected}'`,
  });
}

// Null when the app folder is inside a git repository.
async function gitRepositoryProblem(ctx: CheckContext): Promise<CheckOutcome | null> {
  const result = await ctx.deps.run('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: ctx.options.root,
  });
  if (result.code === 127) return { status: 'unknown', detail: 'git is not installed or not on PATH' };
  if (result.code === 0 && result.stdout.trim() === 'true') return null;
  return {
    status: 'fail',
    detail: 'the app folder is not inside a git repository',
    fix: 'git init (or move the app inside your git repository)',
  };
}

async function checkGit(ctx: CheckContext): Promise<CheckResult> {
  const problem = await gitRepositoryProblem(ctx);
  return makeCheck('git', 'git repository', [], problem ?? { status: 'pass', detail: 'inside a git repository' });
}

async function checkClaude(ctx: CheckContext): Promise<CheckResult> {
  if (ctx.options.model === APPLE_MODEL) {
    return makeCheck('claude', 'claude on PATH', [], { status: 'skip', detail: 'not needed with --model apple' });
  }
  const found = findOnPath('claude', ctx.deps.env.PATH, ctx.deps.isExecutable);
  if (!found) {
    return makeCheck('claude', 'claude on PATH', [], {
      status: 'fail',
      detail: "'claude' was not found on PATH",
      fix: "Install Claude Code with 'curl -fsSL https://claude.ai/install.sh | bash' (see https://code.claude.com/docs/en/setup), then run 'claude' once to sign in, or connect Fireworks Nexus with 'nexus login' and 'nexus claude on'.",
    });
  }
  // With --model auto the Nexus check covers the login.
  if (ctx.options.model === NEXUS_MODEL) {
    return makeCheck('claude', 'claude on PATH', [], { status: 'pass', detail: found });
  }
  const login = await claudeLogin(ctx.deps, ctx.options.root);
  if (login === 'signed-out') {
    return makeCheck('claude', 'claude on PATH', [], {
      status: 'fail',
      detail: `${found} is not signed in`,
      fix: "Run 'claude' once to sign in.",
    });
  }
  return makeCheck('claude', 'claude on PATH', [], {
    status: 'pass',
    detail: `${found}, ${login === 'signed-in' ? 'signed in' : 'could not tell if it is signed in'}`,
  });
}

function checkAppleModel(ctx: CheckContext): CheckResult {
  const title = "tools for Apple's on-device model";
  if (ctx.options.model !== APPLE_MODEL) {
    return makeCheck('apple-model', title, [], { status: 'skip', detail: 'not applicable (requires --model apple)' });
  }
  const found = findOnPath('xcrun', ctx.deps.env.PATH, ctx.deps.isExecutable);
  if (!found) {
    return makeCheck('apple-model', title, [], {
      status: 'fail',
      detail: "'xcrun' was not found on PATH",
      fix: 'Install Xcode 26 or later on a Mac with Apple Intelligence turned on.',
    });
  }
  return makeCheck('apple-model', title, [], { status: 'pass', detail: found });
}

async function checkNexus(ctx: CheckContext): Promise<CheckResult> {
  if (ctx.options.model !== NEXUS_MODEL) {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'skip',
      detail: `not applicable (requires --model ${NEXUS_MODEL})`,
    });
  }
  const nexus = findOnPath('nexus', ctx.deps.env.PATH, ctx.deps.isExecutable);
  if (!nexus) {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'fail',
      detail: "'nexus' was not found on PATH",
      fix: "Install the Nexus CLI with 'curl -fsSL https://nexus.fireworks.ai/install.sh | bash' (see https://docs.fireworks.ai/nexus/quickstart; needs Node.js 22 or later), then run 'nexus login' and 'nexus claude on'.",
    });
  }
  const result: RunnerResult = await ctx.deps.run('nexus', ['claude', 'status'], {
    cwd: ctx.options.root,
    timeoutMs: NEXUS_STATUS_TIMEOUT_MS,
  });
  if (result.timedOut) {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'unknown',
      detail: `nexus claude status did not answer within ${NEXUS_STATUS_TIMEOUT_MS / 1000} seconds`,
    });
  }
  if (result.code === 127) {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'unknown',
      detail: 'could not run nexus claude status',
    });
  }
  if (result.code !== 0) {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'fail',
      detail: `nexus claude status failed (exit ${result.code})`,
      fix: "Run 'nexus login' and 'nexus claude on'.",
    });
  }
  const output = result.stdout;
  const connection = nexusConnection(output);
  const provider = /^Provider:\s*(.+)$/m.exec(output)?.[1]?.trim();
  const model = /^Model:\s*(\S+)/m.exec(output)?.[1];
  if (!connection) {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'unknown',
      detail: 'nexus claude status did not report a Connection line',
    });
  }
  const summary = [
    `Connection: ${connection}`,
    ...(provider ? [`Provider: ${provider}`] : []),
    ...(model ? [`Model: ${model}`] : []),
  ].join(', ');
  if (connection.toLowerCase() !== 'on') {
    return makeCheck('nexus', 'Nexus connection', [], {
      status: 'fail',
      detail: summary,
      fix: 'nexus claude on',
    });
  }
  return makeCheck('nexus', 'Nexus connection', [], { status: 'pass', detail: summary });
}

function checkMetroToken(ctx: CheckContext): CheckResult {
  const file = findFirstExisting(ctx, METRO_FILES);
  if (!file) {
    return makeCheck('metro-token', 'Metro /swipe-token route', ['lan'], {
      status: 'fail',
      detail: 'no metro.config.js found',
      fix: 'npx expo-swipe init --lan --write',
    });
  }
  const source = ctx.deps.readFile(join(ctx.options.root, file));
  if (source === null) {
    return makeCheck('metro-token', 'Metro /swipe-token route', ['lan'], {
      status: 'unknown',
      detail: `could not read ${file}`,
    });
  }
  const analysis = analyzeMetroConfig(source, file);
  if (analysis.status === 'present') {
    return makeCheck('metro-token', 'Metro /swipe-token route', ['lan'], {
      status: 'pass',
      detail: file,
    });
  }
  if (analysis.status === 'unknown') {
    return makeCheck('metro-token', 'Metro /swipe-token route', ['lan'], {
      status: 'unknown',
      detail: analysis.reason,
    });
  }
  return makeCheck('metro-token', 'Metro /swipe-token route', ['lan'], {
    status: 'fail',
    detail: `${file} has no /swipe-token route`,
    fix: 'npx expo-swipe init --lan --write',
  });
}

function checkTokenGitignore(ctx: CheckContext): CheckResult {
  const source = ctx.deps.readFile(join(ctx.options.root, '.gitignore'));
  if (source === null) {
    return makeCheck('token-gitignore', '.swipe-token ignored by git', ['lan', 'remote'], {
      status: 'fail',
      detail: 'no .gitignore found',
      fix: "echo '.swipe-token' >> .gitignore",
    });
  }
  const ignored = source
    .split(/\r?\n/)
    .some((line) => /^\s*\/?\.swipe-token\s*$/.test(line));
  if (ignored) {
    return makeCheck('token-gitignore', '.swipe-token ignored by git', ['lan', 'remote'], {
      status: 'pass',
      detail: '.gitignore',
    });
  }
  return makeCheck('token-gitignore', '.swipe-token ignored by git', ['lan', 'remote'], {
    status: 'fail',
    detail: '.swipe-token is not in .gitignore',
    fix: "echo '.swipe-token' >> .gitignore",
  });
}

function checkScheme(ctx: CheckContext): CheckResult {
  const isExpo = appIsExpo(ctx);
  const appJson = ctx.deps.readFile(join(ctx.options.root, 'app.json'));
  const dynamicConfig = findFirstExisting(ctx, [
    'app.config.ts',
    'app.config.js',
    'app.config.mjs',
    'app.config.cjs',
  ]);
  let infoPlist: string | null = null;
  if (!isExpo) {
    const iosNames = ctx.deps.listDir(join(ctx.options.root, 'ios')) ?? [];
    for (const name of iosNames) {
      const candidate = join(ctx.options.root, 'ios', name, 'Info.plist');
      if (ctx.deps.exists(candidate)) {
        infoPlist = ctx.deps.readFile(candidate);
        break;
      }
    }
  }
  const analysis = analyzeScheme({ appJson, dynamicConfig, isExpo, infoPlist });
  if (analysis.status === 'present') {
    return makeCheck('scheme', 'App URL scheme', ['remote'], {
      status: 'pass',
      detail: `${analysis.scheme} (${analysis.file})`,
    });
  }
  if (analysis.status === 'missing') {
    return makeCheck('scheme', 'App URL scheme', ['remote'], {
      status: 'fail',
      detail: analysis.reason,
      fix: 'npx expo-swipe init --remote --write (or add "scheme" under expo in app.json)',
    });
  }
  return makeCheck('scheme', 'App URL scheme', ['remote'], {
    status: 'unknown',
    detail: analysis.reason,
    fix: 'Set expo.scheme in app.json or app.config.ts, or pass --pair-scheme',
  });
}

function checkDevClient(ctx: CheckContext): CheckResult {
  const pkg = readPackageJson(ctx);
  if (!pkg) {
    return makeCheck('dev-client', 'expo-dev-client installed', ['remote'], {
      status: 'unknown',
      detail: 'could not read package.json',
    });
  }
  const declared = dependencyNames(pkg.parsed).has('expo-dev-client');
  const installed = ctx.deps.exists(
    join(ctx.options.root, 'node_modules', 'expo-dev-client', 'package.json'),
  );
  if (declared || installed) {
    return makeCheck('dev-client', 'expo-dev-client installed', ['remote'], {
      status: 'pass',
      detail: declared ? 'package.json' : 'node_modules',
    });
  }
  return makeCheck('dev-client', 'expo-dev-client installed', ['remote'], {
    status: 'fail',
    detail: 'expo-dev-client is not installed',
    fix: 'npx expo install expo-dev-client',
  });
}

function checkCloudflared(ctx: CheckContext): CheckResult {
  const found = findOnPath('cloudflared', ctx.deps.env.PATH, ctx.deps.isExecutable);
  if (!found) {
    return makeCheck('cloudflared', 'cloudflared on PATH', ['remote'], {
      status: 'fail',
      detail: "'cloudflared' was not found on PATH",
      fix: brewCommand('cloudflared', ctx.deps.platform) ?? installAdvice('cloudflared', ctx.deps.platform),
    });
  }
  return makeCheck('cloudflared', 'cloudflared on PATH', ['remote'], {
    status: 'pass',
    detail: found,
  });
}

async function checkMetroReachable(ctx: CheckContext): Promise<CheckResult> {
  const port = ctx.options.metroPort ?? 8081;
  if (!ctx.options.remote) return skipped('metro', `Metro reachable on port ${port}`, ['remote']);
  const status = await ctx.deps.probeMetro(port);
  if (status === 'metro') {
    return makeCheck('metro', `Metro reachable on port ${port}`, ['remote'], {
      status: 'pass',
      detail: `127.0.0.1:${port}`,
    });
  }
  if (status === 'other') {
    return makeCheck('metro', `Metro reachable on port ${port}`, ['remote'], {
      status: 'fail',
      detail: `something else is listening on ${port}`,
      fix: `Stop the other process on port ${port} or pass --metro-port <n>`,
    });
  }
  return makeCheck('metro', `Metro reachable on port ${port}`, ['remote'], {
    status: 'fail',
    detail: `Metro is not listening on 127.0.0.1:${port}`,
    fix: `Start Metro on port ${port}: npx expo start --dev-client`,
  });
}

async function checkGh(ctx: CheckContext): Promise<CheckResult> {
  if (!ctx.options.pr) return skipped('gh', 'gh installed and authenticated', ['pr']);
  const found = findOnPath('gh', ctx.deps.env.PATH, ctx.deps.isExecutable);
  if (!found) {
    return makeCheck('gh', 'gh installed and authenticated', ['pr'], {
      status: 'fail',
      detail: "'gh' was not found on PATH",
      fix: "Install the GitHub CLI (https://cli.github.com), then run 'gh auth login'.",
    });
  }
  const result = await ctx.deps.run('gh', ['auth', 'status'], { cwd: ctx.options.root });
  if (result.code === 0) {
    return makeCheck('gh', 'gh installed and authenticated', ['pr'], {
      status: 'pass',
      detail: 'signed in',
    });
  }
  if (result.code === 127) {
    return makeCheck('gh', 'gh installed and authenticated', ['pr'], {
      status: 'unknown',
      detail: 'could not run gh auth status',
    });
  }
  return makeCheck('gh', 'gh installed and authenticated', ['pr'], {
    status: 'fail',
    detail: 'gh is not signed in',
    fix: 'gh auth login',
  });
}

async function checkPushRemote(ctx: CheckContext): Promise<CheckResult> {
  if (!ctx.options.pr) return skipped('push-remote', 'git remote for pull requests', ['pr']);
  const problem = await gitRepositoryProblem(ctx);
  if (problem) return makeCheck('push-remote', 'git remote for pull requests', ['pr'], problem);
  const git = (args: string[]) => ctx.deps.run('git', args, { cwd: ctx.options.root });
  const head = await git(['rev-parse', 'HEAD']);
  if (head.code !== 0) {
    return makeCheck('push-remote', 'git remote for pull requests', ['pr'], {
      status: 'unknown',
      detail: 'the git repository has no commits yet',
    });
  }
  const branch = await git(['symbolic-ref', '--short', '-q', 'HEAD']);
  if (branch.code !== 0 || !branch.stdout.trim()) {
    return makeCheck('push-remote', 'git remote for pull requests', ['pr'], {
      status: 'fail',
      detail: 'the git repository has a detached HEAD',
      fix: 'git checkout -b main (or check out a branch)',
    });
  }
  const remotes = await git(['remote']);
  const names = remotes.stdout.split(/\s+/).filter(Boolean);
  if (names.length === 0) {
    return makeCheck('push-remote', 'git remote for pull requests', ['pr'], {
      status: 'fail',
      detail: 'no git remote is configured',
      fix: 'git remote add origin <url>',
    });
  }
  const remote = names.includes('origin') ? 'origin' : names[0];
  const reachable = await git(['ls-remote', '--heads', remote]);
  if (reachable.code !== 0) {
    return makeCheck('push-remote', 'git remote for pull requests', ['pr'], {
      status: 'fail',
      detail: `remote '${remote}' is not reachable`,
      fix: 'git remote -v (check the remote URL and your access)',
    });
  }
  return makeCheck('push-remote', 'git remote for pull requests', ['pr'], {
    status: 'pass',
    detail: `${remote} (branch ${branch.stdout.trim()})`,
  });
}

function hasMobbinAccessToken(source: string | null): boolean {
  if (source === null) return false;
  try {
    const parsed: unknown = JSON.parse(source);
    if (typeof parsed !== 'object' || parsed === null) return false;
    const accessToken = (parsed as Record<string, unknown>).accessToken;
    return typeof accessToken === 'string' && accessToken !== '';
  } catch {
    return false;
  }
}

function checkMobbin(ctx: CheckContext): CheckResult {
  const tokenPath = defaultMobbinTokenPath(ctx.deps.env);
  if (!hasMobbinAccessToken(ctx.deps.readFile(tokenPath))) {
    return makeCheck('mobbin', 'Mobbin connection', ['mobbin'], {
      status: 'fail',
      detail: 'Mobbin is not connected',
      fix: 'npx expo-swipe mobbin login',
    });
  }
  return makeCheck('mobbin', 'Mobbin connection', ['mobbin'], {
    status: 'pass',
    detail: `connected (${tokenPath})`,
  });
}

function isApplicable(modes: DoctorMode[], options: DoctorOptions): boolean {
  if (modes.length === 0) return true;
  return modes.some((mode) => options[mode]);
}

function skipDetail(modes: DoctorMode[]): string {
  if (modes.length === 1) return `not applicable (requires --${modes[0]})`;
  return `not applicable (requires ${modes.map((mode) => `--${mode}`).join(' or ')})`;
}

function skipped(id: string, title: string, modes: DoctorMode[]): CheckResult {
  return makeCheck(id, title, modes, { status: 'skip', detail: skipDetail(modes) });
}

export async function runDoctor(
  options: DoctorOptions,
  deps: DoctorDeps,
): Promise<DoctorReport> {
  const ctx: CheckContext = { options, deps };
  const checks: CheckResult[] = [
    checkPackage(ctx),
    checkBabel(ctx),
    checkProvider(ctx),
    await checkGit(ctx),
    await checkClaude(ctx),
    await checkNexus(ctx),
    checkAppleModel(ctx),
    checkMetroToken(ctx),
    checkTokenGitignore(ctx),
    checkScheme(ctx),
    checkDevClient(ctx),
    checkCloudflared(ctx),
    await checkMetroReachable(ctx),
    await checkGh(ctx),
    await checkPushRemote(ctx),
    checkMobbin(ctx),
  ];
  const filtered = checks.map((check) =>
    isApplicable(check.modes, options)
      ? check
      : skipped(check.id, check.title, check.modes),
  );
  const ok = filtered.every((check) => check.status === 'pass' || check.status === 'skip');
  return { ok, root: options.root, version: options.version, checks: filtered };
}


export async function runModeChecks(
  options: DoctorOptions,
  deps: DoctorDeps,
): Promise<CheckResult[]> {
  const ctx: CheckContext = { options, deps };
  const checks: CheckResult[] = [];
  if (options.lan) checks.push(checkMetroToken(ctx));
  if (options.lan || options.remote) checks.push(checkTokenGitignore(ctx));
  if (options.remote) {
    checks.push(checkScheme(ctx));
    checks.push(checkDevClient(ctx));
    checks.push(checkCloudflared(ctx));
    checks.push(await checkMetroReachable(ctx));
  }
  if (options.pr) {
    checks.push(await checkGh(ctx));
    checks.push(await checkPushRemote(ctx));
  }
  if (options.mobbin) checks.push(checkMobbin(ctx));
  return checks;
}

export function formatFixLine(check: CheckResult): string {
  const fix = check.fix ? `. Fix: ${check.fix.split('\n').join(' ')}` : '';
  return `[swipe] ${check.title}: ${check.detail}${fix}`;
}

export function formatDoctorReport(report: DoctorReport): string[] {
  const lines: string[] = [];
  for (const check of report.checks) {
    if (check.status === 'pass') {
      lines.push(`PASS  ${check.title}: ${check.detail}`);
    } else if (check.status === 'skip') {
      lines.push(`N/A   ${check.title}: ${check.detail}`);
    } else if (check.status === 'fail') {
      lines.push(`FAIL  ${check.title}: ${check.detail}`);
      if (check.fix) {
        const fixLines = check.fix.split('\n');
        lines.push(`      fix: ${fixLines[0]}`);
        for (const line of fixLines.slice(1)) lines.push(`      ${line}`);
      }
    } else {
      lines.push(`UNKNOWN  ${check.title}: could not tell — ${check.detail}`);
      if (check.fix) {
        const fixLines = check.fix.split('\n');
        lines.push(`      fix: ${fixLines[0]}`);
        for (const line of fixLines.slice(1)) lines.push(`      ${line}`);
      }
    }
  }
  return lines;
}
