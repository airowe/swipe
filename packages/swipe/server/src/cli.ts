import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { claudeLogin } from './claudeLogin';
import {
  executableFile,
  findOnPath,
  HELP_TEXT,
  isSubcommand,
  parseCliArgs,
  parseSubcommandArgs,
  type MobbinSubcommandOptions,
  type NewSubcommandOptions,
} from './cliArgs';
import { APPLE_MODEL, NEXUS_MODEL, resolveModel } from './model';
import { startServer, type StartServerOptions } from './main';
import {
  createNodeDoctorDeps,
  formatDoctorReport,
  runDoctor,
  type DoctorDeps,
} from './doctor';
import {
  createNodeInitDeps,
  formatInitPlan,
  runInit,
  type InitDeps,
} from './init';
import {
  clearMobbinTokens,
  defaultMobbinTokenPath,
  loginMobbin,
  readMobbinTokens,
  type MobbinTokens,
} from './mobbinAuth';
import { MobbinError } from './mobbinMcp';
import { createNewApp, createNewAppAsk, createNodeNewAppDeps, isDirectory, type NewAppDeps } from './newApp';

const CLAUDE_NOT_FOUND =
  "Swipe needs Claude Code: 'claude' was not found on PATH. Install it from https://code.claude.com/docs/en/setup and run 'claude' once to sign in";
export const CLAUDE_MISSING_MESSAGE =
  `${CLAUDE_NOT_FOUND}, or use --model apple to run on this Mac.`;
const CLAUDE_SIGNED_OUT = "claude is not signed in. Run 'claude' once to sign in, then try again.";
const APPLE_NEW_APP_MESSAGE =
  "Apple's on-device model cannot generate a whole app: its context is too small. Use another --model with --prompt.";

export type MobbinCliDeps = {
  tokenPath: string;
  login: (options: { tokenPath: string; onAuthorizeUrl: (url: string) => void }) => Promise<MobbinTokens>;
  readTokens: (path: string) => MobbinTokens | null;
  clearTokens: (path: string) => boolean;
};

export type CliRuntime = {
  cwd: string;
  version: string;
  env: NodeJS.ProcessEnv;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  platform?: NodeJS.Platform;
  isExecutable?: (file: string) => boolean;
  isDirectory?: (path: string) => boolean;
  exists?: (path: string) => boolean;
  readFile?: (path: string) => string;
  start?: (options: StartServerOptions) => void | Promise<void>;
  doctorDeps?: DoctorDeps;
  initDeps?: InitDeps;
  mobbinDeps?: MobbinCliDeps;
  newDeps?: NewAppDeps;
};

function rejectRoot(root: string, runtime: CliRuntime): boolean {
  if ((runtime.isDirectory ?? isDirectory)(root)) return false;
  runtime.stderr(`${root} is not a folder. Pass your app folder with --root <dir>.`);
  return true;
}

function rejectMissingPackageJson(
  root: string,
  command: string,
  exists: (path: string) => boolean,
  runtime: CliRuntime,
): boolean {
  if (exists(join(root, 'package.json'))) return false;
  runtime.stderr(`No package.json in ${root}. Run ${command} in your app folder, or pass it with --root <dir>.`);
  return true;
}

export function runCli(argv: readonly string[], runtime: CliRuntime): number | Promise<number> {
  if (argv.includes('--help')) {
    runtime.stdout(HELP_TEXT.trimEnd());
    return 0;
  }
  if (argv.includes('--version')) {
    runtime.stdout(runtime.version);
    return 0;
  }
  if (isSubcommand(argv[0])) {
    return runSubcommand(argv, runtime);
  }
  const parsed = parseCliArgs(argv, runtime.env, runtime.cwd);
  if (!parsed.ok) {
    runtime.stderr(parsed.error);
    runtime.stderr('Run expo-swipe --help for usage.');
    return 1;
  }
  if (rejectRoot(parsed.options.root, runtime)) return 1;
  if (rejectMissingPackageJson(parsed.options.root, 'expo-swipe', runtime.exists ?? existsSync, runtime)) return 1;
  const isExecutable = runtime.isExecutable ?? executableFile;
  if (parsed.options.model !== APPLE_MODEL && !findOnPath('claude', runtime.env.PATH, isExecutable)) {
    const onMac = (runtime.platform ?? process.platform) === 'darwin';
    runtime.stderr(onMac ? CLAUDE_MISSING_MESSAGE : `${CLAUDE_NOT_FOUND}.`);
    return 1;
  }
  let figmaToken = runtime.env.FIGMA_TOKEN?.trim() || undefined;
  if (parsed.options.figmaTokenFile) {
    const readFile = runtime.readFile ?? ((path: string) => readFileSync(path, 'utf8'));
    try {
      figmaToken = readFile(parsed.options.figmaTokenFile).trim() || undefined;
    } catch (error) {
      runtime.stderr(`Could not read the Figma token file: ${(error as Error).message}`);
      return 1;
    }
  }
  const start = runtime.start ?? startServer;
  const starting = start({
    root: parsed.options.root,
    port: parsed.options.port,
    poolSize: parsed.options.poolSize,
    model: parsed.options.model,
    lan: parsed.options.lan,
    tokenFile: parsed.options.tokenFile,
    figmaToken,
    tokens: parsed.options.tokens,
    pr: parsed.options.pr,
    remote: parsed.options.remote,
    pairScheme: parsed.options.pairScheme,
    metroPort: parsed.options.metroPort,
    deviceLabel: parsed.options.deviceLabel,
    mobbin: parsed.options.mobbin,
    askTimeoutMs: parsed.options.askTimeoutMs,
  });
  return starting instanceof Promise ? starting.then(() => 0) : 0;
}

async function runSubcommand(argv: readonly string[], runtime: CliRuntime): Promise<number> {
  const parsed = parseSubcommandArgs(argv, runtime.env, runtime.cwd);
  if (!parsed.ok) {
    runtime.stderr(parsed.error);
    runtime.stderr('Run expo-swipe --help for usage.');
    return 1;
  }
  if (parsed.options.command === 'mobbin') {
    return runMobbinSubcommand(parsed.options, runtime);
  }
  if (parsed.options.command === 'doctor') {
    const options = parsed.options;
    if (rejectRoot(options.root, runtime)) return 1;
    const deps = runtime.doctorDeps ?? createNodeDoctorDeps();
    const report = await runDoctor(
      {
        root: options.root,
        version: runtime.version,
        lan: options.lan,
        remote: options.remote,
        pr: options.pr,
        mobbin: options.mobbin,
        model: options.model,
        metroPort: options.metroPort,
      },
      deps,
    );
    if (options.json) {
      runtime.stdout(JSON.stringify(report, null, 2));
    } else {
      for (const line of formatDoctorReport(report)) runtime.stdout(line);
    }
    return report.ok ? 0 : 1;
  }
  if (parsed.options.command === 'new') {
    return runNew(parsed.options, runtime);
  }
  const options = parsed.options;
  if (rejectRoot(options.root, runtime)) return 1;
  const deps = runtime.initDeps ?? createNodeInitDeps();
  if (rejectMissingPackageJson(options.root, 'init', deps.exists, runtime)) return 1;
  const result = await runInit(
    {
      root: options.root,
      version: runtime.version,
      lan: options.lan,
      remote: options.remote,
      pr: options.pr,
      write: options.write,
      force: options.force,
      metroPort: options.metroPort,
    },
    deps,
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === undefined) throw error;
    runtime.stderr(
      `Could not write the setup changes: ${error.message}. Check that you can write to ${options.root}, then run init again.`,
    );
    return null;
  });
  if (!result) return 1;
  for (const line of formatInitPlan(result.plan, { write: options.write })) {
    runtime.stdout(line);
  }
  if (options.write && result.conflicts.length > 0) {
    runtime.stderr(
      `Refusing to write: ${result.conflicts.join(', ')} ${result.conflicts.length === 1 ? 'is' : 'are'} untracked or ${result.conflicts.length === 1 ? 'has' : 'have'} uncommitted changes. Commit ${result.conflicts.length === 1 ? 'it' : 'them'} (or stash your changes), or pass --force to overwrite ${result.conflicts.length === 1 ? 'it' : 'them'}.`,
    );
    return 1;
  }
  if (options.write) {
    for (const line of formatDoctorReport(result.doctor)) runtime.stdout(line);
  }
  return 0;
}

function defaultMobbinDeps(env: NodeJS.ProcessEnv): MobbinCliDeps {
  return {
    tokenPath: defaultMobbinTokenPath(env),
    login: loginMobbin,
    readTokens: readMobbinTokens,
    clearTokens: clearMobbinTokens,
  };
}

async function runMobbinSubcommand(
  options: MobbinSubcommandOptions,
  runtime: CliRuntime,
): Promise<number> {
  const deps = runtime.mobbinDeps ?? defaultMobbinDeps(runtime.env);
  if (options.action === 'status') {
    const connected = (deps.readTokens(deps.tokenPath)?.accessToken ?? '') !== '';
    if (options.json) {
      runtime.stdout(JSON.stringify({ connected }));
    } else {
      runtime.stdout(
        connected ? 'Mobbin: connected' : "Mobbin: not connected. Run 'npx expo-swipe mobbin login'.",
      );
    }
    return connected ? 0 : 1;
  }
  if (options.action === 'logout') {
    runtime.stdout(deps.clearTokens(deps.tokenPath) ? 'Mobbin disconnected.' : 'Mobbin was not connected.');
    return 0;
  }
  // The URL carries only the client id, state and PKCE challenge, never a secret.
  const onAuthorizeUrl = (url: string) => {
    runtime.stdout(`Opening Mobbin login in your browser. If it does not open, visit: ${url}`);
    runtime.stdout('Waiting for the Mobbin login to finish in the browser (Ctrl+C to cancel).');
  };
  try {
    await deps.login({ tokenPath: deps.tokenPath, onAuthorizeUrl });
  } catch (error) {
    if (error instanceof MobbinError) {
      runtime.stderr(error.message);
      return 1;
    }
    throw error;
  }
  runtime.stdout('Mobbin connected.');
  return 0;
}

async function runNew(options: NewSubcommandOptions, runtime: CliRuntime): Promise<number> {
  const name = basename(options.dir);
  const base = runtime.newDeps ?? createNodeNewAppDeps();
  let ask = base.ask;
  if (options.prompt !== undefined && options.model === APPLE_MODEL) {
    runtime.stderr(APPLE_NEW_APP_MESSAGE);
    return 1;
  }
  if (options.prompt !== undefined && ask === undefined) {
    if (!findOnPath('claude', runtime.env.PATH, runtime.isExecutable ?? executableFile)) {
      runtime.stderr(`${CLAUDE_NOT_FOUND}.`);
      return 1;
    }
    if (!options.dryRun && options.model !== NEXUS_MODEL) {
      const login = await claudeLogin({ run: base.run, readFile: base.readFile, env: runtime.env }, options.dir);
      if (login === 'signed-out') {
        runtime.stderr(CLAUDE_SIGNED_OUT);
        return 1;
      }
    }
    ask = createNewAppAsk(options.dir, resolveModel(options.model));
  }
  const result = await createNewApp({
    dir: options.dir,
    name,
    ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
    install: options.install,
    dryRun: options.dryRun,
    force: options.force,
    swipeVersion: runtime.version,
    deps: { ...base, ...(ask ? { ask } : {}), log: runtime.stdout },
  });
  if (!result.ok) {
    runtime.stderr(result.error);
    return 1;
  }
  if (result.dryRun) {
    runtime.stdout('Dry run: nothing written or run.');
    runtime.stdout(`Would create ${name} in ${options.dir}:`);
  } else {
    runtime.stdout(`Created ${name} in ${options.dir}:`);
  }
  for (const file of result.files) runtime.stdout(`  ${file}`);
  if (result.generated.length > 0) {
    runtime.stdout(`Generated ${result.generated.length} files:`);
    for (const file of result.generated) runtime.stdout(`  ${file}`);
  }
  if (result.dryRun) {
    runtime.stdout('Would run:');
    for (const command of result.commands) runtime.stdout(`  ${command}`);
  }
  for (const action of result.actions) runtime.stdout(action);
  runtime.stdout('Next steps:');
  for (const step of result.nextSteps) runtime.stdout(`  ${step}`);
  return 0;
}
