import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { findOnPath, HELP_TEXT, parseCliArgs, parseSubcommandArgs } from './cliArgs';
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

export const CLAUDE_MISSING_MESSAGE =
  "Swipe needs Claude Code (routed through Fireworks Nexus) installed: 'claude' was not found on PATH. Install Claude Code, then run 'nexus login' and 'nexus claude on'.";

export type CliRuntime = {
  cwd: string;
  version: string;
  env: NodeJS.ProcessEnv;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  isExecutable?: (file: string) => boolean;
  readFile?: (path: string) => string;
  start?: (options: StartServerOptions) => void;
  doctorDeps?: DoctorDeps;
  initDeps?: InitDeps;
};

function executableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function runCli(argv: readonly string[], runtime: CliRuntime): number | Promise<number> {
  if (argv[0] === 'doctor' || argv[0] === 'init') {
    return runSubcommand(argv, runtime);
  }
  const parsed = parseCliArgs(argv, runtime.env, runtime.cwd);
  if (!parsed.ok) {
    runtime.stderr(parsed.error);
    runtime.stderr('Run expo-swipe --help for usage.');
    return 1;
  }
  if (parsed.options.help) {
    runtime.stdout(HELP_TEXT.trimEnd());
    return 0;
  }
  if (parsed.options.version) {
    runtime.stdout(runtime.version);
    return 0;
  }
  const isExecutable = runtime.isExecutable ?? executableFile;
  if (!findOnPath('claude', runtime.env.PATH, isExecutable)) {
    runtime.stderr(CLAUDE_MISSING_MESSAGE);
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
  start({
    root: parsed.options.root,
    port: parsed.options.port,
    poolSize: parsed.options.poolSize,
    lan: parsed.options.lan,
    tokenFile: parsed.options.tokenFile,
    figmaToken,
    tokens: parsed.options.tokens,
    pr: parsed.options.pr,
    remote: parsed.options.remote,
    pairScheme: parsed.options.pairScheme,
    metroPort: parsed.options.metroPort,
    deviceLabel: parsed.options.deviceLabel,
  });
  return 0;
}

async function runSubcommand(argv: readonly string[], runtime: CliRuntime): Promise<number> {
  const parsed = parseSubcommandArgs(argv, runtime.env, runtime.cwd);
  if (!parsed.ok) {
    runtime.stderr(parsed.error);
    runtime.stderr('Run expo-swipe --help for usage.');
    return 1;
  }
  if (parsed.options.help) {
    runtime.stdout(HELP_TEXT.trimEnd());
    return 0;
  }
  if (parsed.options.command === 'doctor') {
    const options = parsed.options;
    const deps = runtime.doctorDeps ?? createNodeDoctorDeps();
    const report = await runDoctor(
      {
        root: options.root,
        version: runtime.version,
        lan: options.lan,
        remote: options.remote,
        pr: options.pr,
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
  const options = parsed.options;
  const deps = runtime.initDeps ?? createNodeInitDeps();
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
  );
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
