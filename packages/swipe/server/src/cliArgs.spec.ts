import { describe, expect, it } from 'bun:test';
import { findOnPath, parseCliArgs, parseSubcommandArgs, type CliOptions } from './cliArgs';

const CWD = '/apps/shop';

function parse(
  argv: string[],
  env: Record<string, string | undefined> = {},
): CliOptions {
  const result = parseCliArgs(argv, env, CWD);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.options;
}

function parseError(
  argv: string[],
  env: Record<string, string | undefined> = {},
): string {
  const result = parseCliArgs(argv, env, CWD);
  if (result.ok) throw new Error('expected a parse error');
  return result.error;
}

describe('parseCliArgs defaults', () => {
  it('uses the current directory and built-in defaults when nothing is set', () => {
    expect(parse([])).toEqual({
      root: CWD,
      port: 4318,
      poolSize: 8,
      lan: false,
      tokenFile: '/apps/shop/.swipe-token',
      help: false,
      version: false,
      figmaTokenFile: undefined,
      tokens: undefined,
      pr: false,
      remote: false,
      pairScheme: undefined,
      metroPort: 8081,
      deviceLabel: undefined,
    });
  });

  it('reads every environment variable', () => {
    expect(
      parse([], {
        SWIPE_ROOT: '/other/app',
        SWIPE_PORT: '5000',
        SWIPE_POOL_SIZE: '4',
        SWIPE_LAN: '1',
        SWIPE_TOKEN_FILE: '/tokens/phone',
      }),
    ).toEqual({
      root: '/other/app',
      port: 5000,
      poolSize: 4,
      lan: true,
      tokenFile: '/tokens/phone',
      help: false,
      version: false,
      figmaTokenFile: undefined,
      tokens: undefined,
      pr: false,
      remote: false,
      pairScheme: undefined,
      metroPort: 8081,
      deviceLabel: undefined,
    });
  });

  it('resolves relative environment paths against the current directory', () => {
    const options = parse([], { SWIPE_ROOT: '../other', SWIPE_TOKEN_FILE: 'secrets/token' });
    expect(options.root).toBe('/apps/other');
    expect(options.tokenFile).toBe('/apps/shop/secrets/token');
  });

  it('treats SWIPE_LAN values other than 1 as off', () => {
    expect(parse([], { SWIPE_LAN: '0' }).lan).toBe(false);
    expect(parse([], { SWIPE_LAN: 'true' }).lan).toBe(false);
  });
});

describe('parseCliArgs flags', () => {
  it('accepts every flag', () => {
    expect(
      parse([
        '--root',
        '/work/app',
        '--port',
        '4400',
        '--lan',
        '--token-file',
        '/work/token',
        '--pool-size',
        '2',
      ]),
    ).toEqual({
      root: '/work/app',
      port: 4400,
      poolSize: 2,
      lan: true,
      tokenFile: '/work/token',
      help: false,
      version: false,
      figmaTokenFile: undefined,
      tokens: undefined,
      pr: false,
      remote: false,
      pairScheme: undefined,
      metroPort: 8081,
      deviceLabel: undefined,
    });
  });

  it('accepts --metro-port and --device-label and their environment variables', () => {
    const fromFlags = parse(['--metro-port', '8082', '--device-label', 'Ava']);
    expect(fromFlags.metroPort).toBe(8082);
    expect(fromFlags.deviceLabel).toBe('Ava');
    const fromEnv = parse([], { SWIPE_METRO_PORT: '8083', SWIPE_DEVICE_LABEL: 'Sam' });
    expect(fromEnv.metroPort).toBe(8083);
    expect(fromEnv.deviceLabel).toBe('Sam');
    expect(parse(['--metro-port=8084'], { SWIPE_METRO_PORT: '8083' }).metroPort).toBe(8084);
    expect(parseError(['--metro-port', '0'])).toBe('Invalid --metro-port: 0');
  });

  it('accepts --flag=value', () => {
    const options = parse(['--root=/work/app', '--port=4401', '--token-file=/work/t', '--pool-size=6']);
    expect(options.root).toBe('/work/app');
    expect(options.port).toBe(4401);
    expect(options.tokenFile).toBe('/work/t');
    expect(options.poolSize).toBe(6);
  });

  it('lets a flag win over its environment variable', () => {
    const env = {
      SWIPE_ROOT: '/env/app',
      SWIPE_PORT: '5000',
      SWIPE_POOL_SIZE: '4',
      SWIPE_TOKEN_FILE: '/env/token',
    };
    const options = parse(
      ['--root', '/flag/app', '--port', '6000', '--pool-size', '2', '--token-file', '/flag/token'],
      env,
    );
    expect(options.root).toBe('/flag/app');
    expect(options.port).toBe(6000);
    expect(options.poolSize).toBe(2);
    expect(options.tokenFile).toBe('/flag/token');
  });

  it('resolves relative flag paths against the current directory', () => {
    const options = parse(['--root', 'app', '--token-file', '.swipe-token']);
    expect(options.root).toBe('/apps/shop/app');
    expect(options.tokenFile).toBe('/apps/shop/.swipe-token');
  });

  it('recognises --help and --version', () => {
    expect(parse(['--help']).help).toBe(true);
    expect(parse(['--version']).version).toBe(true);
  });

  it('turns on remote mode with --remote or SWIPE_REMOTE=1 and reads --pair-scheme', () => {
    expect(parse([]).remote).toBe(false);
    expect(parse(['--remote']).remote).toBe(true);
    expect(parse([], { SWIPE_REMOTE: '1' }).remote).toBe(true);
    expect(parse(['--pair-scheme', 'swipeshop']).pairScheme).toBe('swipeshop');
    expect(parse([], { SWIPE_PAIR_SCHEME: 'myscheme' }).pairScheme).toBe('myscheme');
    expect(parse(['--pair-scheme', 'flag'], { SWIPE_PAIR_SCHEME: 'env' }).pairScheme).toBe('flag');
  });

  it('turns on pull request mode with --pr or SWIPE_PR=1', () => {
    expect(parse([]).pr).toBe(false);
    expect(parse(['--pr']).pr).toBe(true);
    expect(parse([], { SWIPE_PR: '1' }).pr).toBe(true);
    expect(parse([], { SWIPE_PR: '0' }).pr).toBe(false);
  });

  it('accepts --tokens and SWIPE_TOKENS, with the flag winning', () => {
    expect(parse(['--tokens', 'design/tokens.json']).tokens).toBe('/apps/shop/design/tokens.json');
    expect(parse(['--tokens=/abs/tokens.json']).tokens).toBe('/abs/tokens.json');
    expect(parse([], { SWIPE_TOKENS: 'theme.ts' }).tokens).toBe('/apps/shop/theme.ts');
    expect(parse(['--tokens', 'flag.json'], { SWIPE_TOKENS: 'env.ts' }).tokens).toBe('/apps/shop/flag.json');
  });

  it('accepts --figma-token-file and resolves it against the current directory', () => {
    const options = parse(['--figma-token-file', 'secrets/figma-token']);
    expect(options.figmaTokenFile).toBe('/apps/shop/secrets/figma-token');
    expect(parse(['--figma-token-file=/abs/token']).figmaTokenFile).toBe('/abs/token');
    expect(parse([]).figmaTokenFile).toBeUndefined();
  });
});

describe('parseCliArgs errors', () => {
  it('rejects a missing flag value', () => {
    expect(parseError(['--root'])).toContain('--root');
    expect(parseError(['--port'])).toContain('--port');
    expect(parseError(['--root', '--lan'])).toContain('--root');
  });

  it('rejects unknown flags and stray arguments', () => {
    expect(parseError(['--bogus'])).toContain('--bogus');
    expect(parseError(['start'])).toContain('start');
  });

  it('rejects invalid ports', () => {
    for (const value of ['0', '65536', 'abc', '43.18', '-1']) {
      expect(parseError(['--port', value])).toContain('port');
    }
    expect(parseError([], { SWIPE_PORT: 'nope' })).toContain('SWIPE_PORT');
  });

  it('rejects invalid pool sizes', () => {
    for (const value of ['0', 'abc', '-2']) {
      expect(parseError(['--pool-size', value])).toContain('pool');
    }
    expect(parseError([], { SWIPE_POOL_SIZE: 'many' })).toContain('SWIPE_POOL_SIZE');
  });
});

describe('findOnPath', () => {
  const files = new Set(['/usr/local/bin/claude']);
  const isExecutable = (file: string) => files.has(file);

  it('finds an executable in a PATH entry', () => {
    expect(findOnPath('claude', '/usr/bin:/usr/local/bin', isExecutable)).toBe(
      '/usr/local/bin/claude',
    );
  });

  it('returns null when the binary is missing or not executable', () => {
    expect(findOnPath('claude', '/usr/bin:/bin', isExecutable)).toBeNull();
    expect(findOnPath('claude', undefined, isExecutable)).toBeNull();
    expect(findOnPath('claude', '', isExecutable)).toBeNull();
  });

  it('skips empty PATH entries', () => {
    expect(findOnPath('claude', ':/usr/local/bin:', isExecutable)).toBe('/usr/local/bin/claude');
  });
});

describe('parseSubcommandArgs', () => {
  it('parses doctor flags', () => {
    const result = parseSubcommandArgs(['doctor', '--root', 'app', '--lan', '--remote', '--pr', '--json', '--metro-port', '9000'], {}, '/work');
    expect(result).toEqual({
      ok: true,
      options: {
        command: 'doctor',
        root: '/work/app',
        lan: true,
        remote: true,
        pr: true,
        metroPort: 9000,
        json: true,
        help: false,
      },
    });
  });

  it('parses init flags', () => {
    const result = parseSubcommandArgs(['init', '--root=app', '--lan', '--write', '--force'], {}, '/work');
    expect(result).toEqual({
      ok: true,
      options: {
        command: 'init',
        root: '/work/app',
        lan: true,
        remote: false,
        pr: false,
        metroPort: 8081,
        write: true,
        force: true,
        help: false,
      },
    });
  });

  it('defaults the root to the working directory', () => {
    const result = parseSubcommandArgs(['doctor'], {}, '/work');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.options.root).toBe('/work');
  });

  it('rejects flags that do not belong to the subcommand', () => {
    expect(parseSubcommandArgs(['doctor', '--write'], {}, '/work')).toEqual({
      ok: false,
      error: 'Unknown option: --write',
    });
    expect(parseSubcommandArgs(['init', '--json'], {}, '/work')).toEqual({
      ok: false,
      error: 'Unknown option: --json',
    });
  });

  it('rejects an unknown subcommand and bad values', () => {
    expect(parseSubcommandArgs(['frobnicate'], {}, '/work')).toEqual({
      ok: false,
      error: 'Unknown command: frobnicate',
    });
    const bad = parseSubcommandArgs(['doctor', '--metro-port', 'nope'], {}, '/work');
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.error).toContain('metro-port');
  });
});
