import { accessSync, constants, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isModelName } from './model';
import { DEFAULT_ASK_TIMEOUT_MS } from './nexus';

export const DEFAULT_PORT = 4318;
export const DEFAULT_POOL_SIZE = 8;
export const DEFAULT_METRO_PORT = 8081;
export const DEFAULT_TOKEN_FILE = '.swipe-token';

export type CliOptions = {
  root: string;
  port: number;
  poolSize: number;
  model: string | undefined;
  lan: boolean;
  tokenFile: string;
  figmaTokenFile: string | undefined;
  tokens: string | undefined;
  pr: boolean;
  remote: boolean;
  pairScheme: string | undefined;
  metroPort: number;
  deviceLabel: string | undefined;
  mobbin: boolean;
  askTimeoutMs: number;
};

export type CliParseResult =
  | { ok: true; options: CliOptions }
  | { ok: false; error: string };

type Env = Record<string, string | undefined>;

export const HELP_TEXT = `Usage: expo-swipe [options]
       expo-swipe doctor [--root <dir>] [--lan] [--remote] [--pr] [--mobbin] [--metro-port <n>] [--model <name>] [--json]
       expo-swipe init [--root <dir>] [--lan] [--remote] [--pr] [--metro-port <n>] [--write] [--force]
       expo-swipe mobbin login|status|logout [--json]
       expo-swipe new <dir> [--prompt <text>] [--model <name>] [--no-install] [--dry-run] [--force]

Starts the Swipe server for the Expo app in the current directory.

Subcommands (only recognised as the first argument):
  doctor               Check the app setup and print one line per check with fixes
  init                 Plan setup edits (dry run; --write applies them)
  mobbin               Connect (login), check (status) or disconnect (logout) your Mobbin account
  new <dir>            Create an Expo Router app in <dir> with Swipe set up, run npm install
                       (skip with --no-install) and commit it with git (--dry-run shows the
                       plan; --force writes into a non-empty folder, keeping other files).
                       --prompt <text> then asks the model for the first screens and commits them

Options:
  --root <dir>         App folder to edit (default: current directory; env SWIPE_ROOT)
  --port <n>           Port to listen on (default: ${DEFAULT_PORT}; env SWIPE_PORT)
  --lan                Listen on all network interfaces for a phone on the same Wi-Fi (env SWIPE_LAN=1)
  --token-file <path>  Where to write the LAN token (default: ${DEFAULT_TOKEN_FILE}; env SWIPE_TOKEN_FILE)
  --pool-size <n>      Number of warm model workers (default: ${DEFAULT_POOL_SIZE}; env SWIPE_POOL_SIZE)
  --ask-timeout <s>    Seconds a claude request may take before it is dropped, 10-600
                       (default: ${DEFAULT_ASK_TIMEOUT_MS / 1000}; env SWIPE_ASK_TIMEOUT)
  --model <name>       Model that writes the versions (env SWIPE_MODEL). Default: auto when Fireworks
                       Nexus is connected, otherwise haiku through your Claude Code login or API key.
                       Any Claude Code model name works; apple runs on this Mac (free, experimental)
  --figma-token-file <path>  Read the Figma access token from a file (default: FIGMA_TOKEN env)
  --tokens <path>      Design tokens file to use (default: auto-discover; env SWIPE_TOKENS)
  --pr                 Record every Keep as a commit on a session branch and one pull request (env SWIPE_PR=1)
  --remote             Expose the server and Metro through two cloudflared tunnels with pairing (env SWIPE_REMOTE=1)
  --pair-scheme <name> App URL scheme used in the pairing link (default: expo.scheme in app.json; env SWIPE_PAIR_SCHEME)
  --metro-port <n>     Local Metro port to tunnel in remote mode (default: ${DEFAULT_METRO_PORT}; env SWIPE_METRO_PORT)
  --device-label <name> Label for the first device that pairs in remote mode; later ones get -2, -3 (default: device-1; env SWIPE_DEVICE_LABEL)
  --mobbin             Turn on Mobbin inspiration search (env SWIPE_MOBBIN=1)
  --help               Show this help
  --version            Show the version
`;

type NumberSetting = { flag: string; env: string; min: number; max: number; unit?: string };

const PORT: NumberSetting = { flag: '--port', env: 'SWIPE_PORT', min: 1, max: 65535 };
const POOL_SIZE: NumberSetting = { flag: '--pool-size', env: 'SWIPE_POOL_SIZE', min: 1, max: 64 };
const METRO_PORT: NumberSetting = { flag: '--metro-port', env: 'SWIPE_METRO_PORT', min: 1, max: 65535 };
const ASK_TIMEOUT: NumberSetting = { flag: '--ask-timeout', env: 'SWIPE_ASK_TIMEOUT', min: 10, max: 600, unit: 'seconds' };

function parseNumber(
  text: string,
  { flag, env, min, max, unit }: NumberSetting,
  argv: readonly string[],
): { value: number } | { error: string } {
  const value = /^\d+$/.test(text) ? Number.parseInt(text, 10) : NaN;
  if (value >= min && value <= max) return { value };
  const source = flagValueFrom(argv, flag) ? flag : env;
  return { error: `Invalid ${source}: ${text}. Use a whole number${unit ? ` of ${unit}` : ''} from ${min} to ${max}.` };
}

const SUBCOMMANDS = ['doctor', 'init', 'mobbin', 'new'] as const;

export function isSubcommand(word: string | undefined): boolean {
  return (SUBCOMMANDS as readonly (string | undefined)[]).includes(word);
}

// One letter added, dropped, changed or swapped with its neighbour.
function isOneEditAway(typed: string, word: string): boolean {
  let start = 0;
  while (start < typed.length && typed[start] === word[start]) start += 1;
  let typedEnd = typed.length;
  let wordEnd = word.length;
  while (typedEnd > start && wordEnd > start && typed[typedEnd - 1] === word[wordEnd - 1]) {
    typedEnd -= 1;
    wordEnd -= 1;
  }
  const typedRest = typed.slice(start, typedEnd);
  const wordRest = word.slice(start, wordEnd);
  if (typedRest.length <= 1 && wordRest.length <= 1) return true;
  return typedRest.length === 2 && typedRest === [...wordRest].reverse().join('');
}

function unknownSubcommand(word: string): string {
  const closest = SUBCOMMANDS.find((command) => isOneEditAway(word, command));
  const suggestion = closest ? ` Did you mean '${closest}'?` : '';
  return `Unexpected argument: ${word}.${suggestion} Subcommands: ${SUBCOMMANDS.join(', ')}.`;
}

function envValue(env: Env, key: string): string | undefined {
  const value = env[key];
  return value === undefined || value === '' ? undefined : value;
}

function flagValue(argv: readonly string[], index: number): { inline?: string } {
  const arg = argv[index];
  const equals = arg.indexOf('=');
  if (equals === -1) return {};
  return { inline: arg.slice(equals + 1) };
}

export function parseCliArgs(
  argv: readonly string[],
  env: Env,
  cwd: string,
): CliParseResult {
  let root = envValue(env, 'SWIPE_ROOT') ?? cwd;
  let portText = envValue(env, 'SWIPE_PORT') ?? String(DEFAULT_PORT);
  let poolText = envValue(env, 'SWIPE_POOL_SIZE') ?? String(DEFAULT_POOL_SIZE);
  let askTimeoutText = envValue(env, 'SWIPE_ASK_TIMEOUT') ?? String(DEFAULT_ASK_TIMEOUT_MS / 1000);
  let model = envValue(env, 'SWIPE_MODEL');
  let tokenFile = envValue(env, 'SWIPE_TOKEN_FILE') ?? DEFAULT_TOKEN_FILE;
  let figmaTokenFile: string | undefined;
  let tokens = envValue(env, 'SWIPE_TOKENS');
  let lan = env.SWIPE_LAN === '1';
  let pr = env.SWIPE_PR === '1';
  let remote = env.SWIPE_REMOTE === '1';
  let pairScheme = envValue(env, 'SWIPE_PAIR_SCHEME');
  let metroPortText = envValue(env, 'SWIPE_METRO_PORT') ?? String(DEFAULT_METRO_PORT);
  let deviceLabel = envValue(env, 'SWIPE_DEVICE_LABEL');
  let mobbin = env.SWIPE_MOBBIN === '1';

  const takeValue = (
    name: string,
    index: number,
    inline: string | undefined,
  ): { value: string; next: number } | { error: string } => {
    if (inline !== undefined) {
      if (inline === '') return { error: `${name} needs a value` };
      return { value: inline, next: index };
    }
    const next = argv[index + 1];
    if (next === undefined || next === '' || next.startsWith('--')) {
      return { error: `${name} needs a value` };
    }
    return { value: next, next: index + 1 };
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--lan') {
      lan = true;
      continue;
    }
    if (arg === '--pr') {
      pr = true;
      continue;
    }
    if (arg === '--remote') {
      remote = true;
      continue;
    }
    if (arg === '--mobbin') {
      mobbin = true;
      continue;
    }
    const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (
      name === '--root' ||
      name === '--port' ||
      name === '--token-file' ||
      name === '--pool-size' ||
      name === '--model' ||
      name === '--figma-token-file' ||
      name === '--tokens' ||
      name === '--pair-scheme' ||
      name === '--metro-port' ||
      name === '--device-label' ||
      name === '--ask-timeout'
    ) {
      const taken = takeValue(name, i, flagValue(argv, i).inline);
      if ('error' in taken) return { ok: false, error: taken.error };
      i = taken.next;
      if (name === '--root') root = taken.value;
      else if (name === '--port') portText = taken.value;
      else if (name === '--model') model = taken.value;
      else if (name === '--token-file') tokenFile = taken.value;
      else if (name === '--figma-token-file') figmaTokenFile = taken.value;
      else if (name === '--tokens') tokens = taken.value;
      else if (name === '--pair-scheme') pairScheme = taken.value;
      else if (name === '--metro-port') metroPortText = taken.value;
      else if (name === '--device-label') deviceLabel = taken.value;
      else if (name === '--ask-timeout') askTimeoutText = taken.value;
      else poolText = taken.value;
      continue;
    }
    if (arg.startsWith('-')) return { ok: false, error: `Unknown option: ${arg}` };
    return { ok: false, error: i === 0 ? unknownSubcommand(arg) : `Unexpected argument: ${arg}` };
  }

  const port = parseNumber(portText, PORT, argv);
  if ('error' in port) return { ok: false, error: port.error };
  const poolSize = parseNumber(poolText, POOL_SIZE, argv);
  if ('error' in poolSize) return { ok: false, error: poolSize.error };
  const metroPort = parseNumber(metroPortText, METRO_PORT, argv);
  if ('error' in metroPort) return { ok: false, error: metroPort.error };
  const askTimeoutSeconds = parseNumber(askTimeoutText, ASK_TIMEOUT, argv);
  if ('error' in askTimeoutSeconds) return { ok: false, error: askTimeoutSeconds.error };

  const modelError = invalidModel(model, argv);
  if (modelError) return { ok: false, error: modelError };

  return {
    ok: true,
    options: {
      root: resolve(cwd, root),
      port: port.value,
      poolSize: poolSize.value,
      model,
      lan,
      tokenFile: resolve(cwd, tokenFile),
      figmaTokenFile: figmaTokenFile === undefined ? undefined : resolve(cwd, figmaTokenFile),
      tokens: tokens === undefined ? undefined : resolve(cwd, tokens),
      pr,
      remote,
      pairScheme,
      metroPort: metroPort.value,
      deviceLabel,
      mobbin,
      askTimeoutMs: askTimeoutSeconds.value * 1000,
    },
  };
}

function invalidModel(model: string | undefined, argv: readonly string[]): string | null {
  if (model === undefined || isModelName(model)) return null;
  return `Invalid ${flagValueFrom(argv, '--model') ? '--model' : 'SWIPE_MODEL'}: ${model}`;
}

function flagValueFrom(argv: readonly string[], name: string): boolean {
  return argv.some((arg) => arg === name || arg.startsWith(`${name}=`));
}

export type DoctorSubcommandOptions = {
  command: 'doctor';
  root: string;
  lan: boolean;
  remote: boolean;
  pr: boolean;
  metroPort: number;
  mobbin: boolean;
  model: string | undefined;
  json: boolean;
};

export type InitSubcommandOptions = {
  command: 'init';
  root: string;
  lan: boolean;
  remote: boolean;
  pr: boolean;
  metroPort: number;
  write: boolean;
  force: boolean;
};

export type MobbinAction = 'login' | 'status' | 'logout';

export type MobbinSubcommandOptions = {
  command: 'mobbin';
  action: MobbinAction;
  json: boolean;
};

export type NewSubcommandOptions = {
  command: 'new';
  dir: string;
  prompt: string | undefined;
  model: string | undefined;
  install: boolean;
  dryRun: boolean;
  force: boolean;
};

export type SubcommandParseResult =
  | { ok: true; options: DoctorSubcommandOptions | InitSubcommandOptions | MobbinSubcommandOptions | NewSubcommandOptions }
  | { ok: false; error: string };

const MOBBIN_ACTIONS: readonly MobbinAction[] = ['login', 'status', 'logout'];

function isMobbinAction(value: string): value is MobbinAction {
  return (MOBBIN_ACTIONS as readonly string[]).includes(value);
}

// The Mobbin login belongs to the user, not the app, so --root is accepted and ignored.
function parseMobbinArgs(argv: readonly string[]): SubcommandParseResult {
  let action: MobbinAction | undefined;
  let json = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--root') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) return { ok: false, error: '--root needs a value' };
      i += 1;
      continue;
    }
    if (arg.startsWith('--root=')) {
      if (arg === '--root=') return { ok: false, error: '--root needs a value' };
      continue;
    }
    if (arg.startsWith('-')) return { ok: false, error: `Unknown option: ${arg}` };
    if (action !== undefined) return { ok: false, error: `Unexpected argument: ${arg}` };
    if (!isMobbinAction(arg)) return { ok: false, error: `Unknown mobbin action: ${arg}` };
    action = arg;
  }
  if (action === undefined) {
    return { ok: false, error: 'Missing mobbin action: login, status or logout' };
  }
  return { ok: true, options: { command: 'mobbin', action, json } };
}

function parseNewArgs(argv: readonly string[], env: Env, cwd: string): SubcommandParseResult {
  let dir: string | undefined;
  let prompt: string | undefined;
  let model = envValue(env, 'SWIPE_MODEL');
  let install = true;
  let dryRun = false;
  let force = false;

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-install') install = false;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--force') force = true;
    else if (arg === '--prompt' || arg.startsWith('--prompt=')) {
      const inline = arg === '--prompt' ? undefined : arg.slice('--prompt='.length);
      const value = inline ?? argv[i + 1];
      if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) {
        return { ok: false, error: '--prompt needs a value' };
      }
      if (inline === undefined) i += 1;
      prompt = value;
    } else if (arg === '--model' || arg.startsWith('--model=')) {
      const inline = flagValue(argv, i).inline;
      const value = inline ?? argv[i + 1];
      if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) {
        return { ok: false, error: '--model needs a value' };
      }
      if (inline === undefined) i += 1;
      model = value;
    } else if (arg.startsWith('-')) return { ok: false, error: `Unknown option: ${arg}` };
    else if (dir !== undefined) return { ok: false, error: `Unexpected argument: ${arg}` };
    else dir = arg;
  }

  const modelError = invalidModel(model, argv);
  if (modelError) return { ok: false, error: modelError };
  if (!dir) {
    return { ok: false, error: 'new needs a target directory: expo-swipe new <dir>' };
  }
  return {
    ok: true,
    options: {
      command: 'new',
      dir: resolve(cwd, dir),
      prompt,
      model,
      install,
      dryRun,
      force,
    },
  };
}

export function parseSubcommandArgs(
  argv: readonly string[],
  env: Env,
  cwd: string,
): SubcommandParseResult {
  const first = argv[0];
  if (first === 'mobbin') return parseMobbinArgs(argv);
  if (first === 'new') return parseNewArgs(argv, env, cwd);
  if (first !== 'doctor' && first !== 'init') {
    return { ok: false, error: `Unknown command: ${first ?? ''}` };
  }
  const command = first;
  let root = envValue(env, 'SWIPE_ROOT') ?? cwd;
  let lan = env.SWIPE_LAN === '1';
  let remote = env.SWIPE_REMOTE === '1';
  let pr = env.SWIPE_PR === '1';
  let metroPortText = envValue(env, 'SWIPE_METRO_PORT') ?? String(DEFAULT_METRO_PORT);
  let mobbin = env.SWIPE_MOBBIN === '1';
  let model = envValue(env, 'SWIPE_MODEL');
  let json = false;
  let write = false;
  let force = false;

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--lan') {
      lan = true;
      continue;
    }
    if (arg === '--remote') {
      remote = true;
      continue;
    }
    if (arg === '--pr') {
      pr = true;
      continue;
    }
    if (arg === '--mobbin') {
      if (command !== 'doctor') return { ok: false, error: 'Unknown option: --mobbin' };
      mobbin = true;
      continue;
    }
    if (arg === '--json') {
      if (command !== 'doctor') return { ok: false, error: 'Unknown option: --json' };
      json = true;
      continue;
    }
    if (arg === '--write') {
      if (command !== 'init') return { ok: false, error: 'Unknown option: --write' };
      write = true;
      continue;
    }
    if (arg === '--force') {
      if (command !== 'init') return { ok: false, error: 'Unknown option: --force' };
      force = true;
      continue;
    }
    const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (name === '--root' || name === '--metro-port' || (name === '--model' && command === 'doctor')) {
      const equals = arg.indexOf('=');
      const inline = equals === -1 ? undefined : arg.slice(equals + 1);
      let value: string;
      if (inline !== undefined) {
        if (inline === '') return { ok: false, error: `${name} needs a value` };
        value = inline;
      } else {
        const next = argv[i + 1];
        if (next === undefined || next === '' || next.startsWith('--')) {
          return { ok: false, error: `${name} needs a value` };
        }
        value = next;
        i += 1;
      }
      if (name === '--root') root = value;
      else if (name === '--model') model = value;
      else metroPortText = value;
      continue;
    }
    if (arg.startsWith('-')) return { ok: false, error: `Unknown option: ${arg}` };
    return { ok: false, error: `Unexpected argument: ${arg}` };
  }

  const metroPort = parseNumber(metroPortText, METRO_PORT, argv);
  if ('error' in metroPort) return { ok: false, error: metroPort.error };
  if (command === 'doctor') {
    const modelError = invalidModel(model, argv);
    if (modelError) return { ok: false, error: modelError };
    return {
      ok: true,
      options: {
        command: 'doctor',
        root: resolve(cwd, root),
        lan,
        remote,
        pr,
        metroPort: metroPort.value,
        mobbin,
        model,
        json,
      },
    };
  }
  return {
    ok: true,
    options: {
      command: 'init',
      root: resolve(cwd, root),
      lan,
      remote,
      pr,
      metroPort: metroPort.value,
      write,
      force,
    },
  };
}

export function executableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findOnPath(
  name: string,
  pathEnv: string | undefined,
  isExecutable: (file: string) => boolean,
): string | null {
  if (!pathEnv) return null;
  for (const dir of pathEnv.split(':')) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}
