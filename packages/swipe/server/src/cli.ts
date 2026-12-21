import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { findOnPath, HELP_TEXT, parseCliArgs } from './cliArgs';
import { startServer, type StartServerOptions } from './main';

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

export function runCli(argv: readonly string[], runtime: CliRuntime): number {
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
