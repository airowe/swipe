import { describe, expect, it } from 'bun:test';
import { HELP_TEXT, findOnPath, parseCliArgs, parseSubcommandArgs, type CliOptions, type NewSubcommandOptions } from './cliArgs';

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
      model: undefined,
      lan: false,
      tokenFile: '/apps/shop/.swipe-token',
      figmaTokenFile: undefined,
      tokens: undefined,
      pr: false,
      remote: false,
      pairScheme: undefined,
      metroPort: 8081,
      deviceLabel: undefined,
      mobbin: false,
      askTimeoutMs: 90_000,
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
      model: undefined,
      lan: true,
      tokenFile: '/tokens/phone',
      figmaTokenFile: undefined,
      tokens: undefined,
      pr: false,
      remote: false,
      pairScheme: undefined,
      metroPort: 8081,
      deviceLabel: undefined,
      mobbin: false,
      askTimeoutMs: 90_000,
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
  it.each(['--root', '--token-file', '--tokens'])('refuses an empty value for %s', (flag) => {
    expect(parseError([flag, ''])).toBe(`${flag} needs a value`);
  });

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
      model: undefined,
      lan: true,
      tokenFile: '/work/token',
      figmaTokenFile: undefined,
      tokens: undefined,
      pr: false,
      remote: false,
      pairScheme: undefined,
      metroPort: 8081,
      deviceLabel: undefined,
      mobbin: false,
      askTimeoutMs: 90_000,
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
    expect(parseError(['--metro-port', '0'])).toBe('Invalid --metro-port: 0. Use a whole number from 1 to 65535.');
  });

  it.each([
    ['the flag', ['--ask-timeout', '120'], {}, 120_000],
    ['the inline flag', ['--ask-timeout=45'], {}, 45_000],
    ['the environment variable', [], { SWIPE_ASK_TIMEOUT: '150' }, 150_000],
    ['the flag over the environment variable', ['--ask-timeout', '100'], { SWIPE_ASK_TIMEOUT: '150' }, 100_000],
  ])('reads the model ask timeout in seconds from %s', (_name, argv, env, expectedMs) => {
    expect(parse(argv, env).askTimeoutMs).toBe(expectedMs);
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

  it('parses --mobbin and SWIPE_MOBBIN=1', () => {
    expect(parseCliArgs(['--mobbin'], {}, '/app')).toMatchObject({ ok: true, options: { mobbin: true } });
    expect(parseCliArgs([], { SWIPE_MOBBIN: '1' }, '/app')).toMatchObject({ ok: true, options: { mobbin: true } });
    expect(parseCliArgs([], {}, '/app')).toMatchObject({ ok: true, options: { mobbin: false } });
    expect(parseCliArgs([], { SWIPE_MOBBIN: 'true' }, '/app')).toMatchObject({ ok: true, options: { mobbin: false } });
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

  it.each([
    ['docter', " Did you mean 'doctor'?"],
    ['doctr', " Did you mean 'doctor'?"],
    ['doctorr', " Did you mean 'doctor'?"],
    ['dcotor', " Did you mean 'doctor'?"],
    ['Init', " Did you mean 'init'?"],
    ['mobin', " Did you mean 'mobbin'?"],
    ['nwe', " Did you mean 'new'?"],
    ['dokter', ''],
    ['./app', ''],
  ])('lists the subcommands when the first argument is %p', (word, suggestion) => {
    expect(parseError([word])).toBe(`Unexpected argument: ${word}.${suggestion} Subcommands: doctor, init, mobbin, new.`);
  });

  it('does not offer subcommands for a later argument, where they are not recognised', () => {
    expect(parseError(['--lan', 'docter'])).toBe('Unexpected argument: docter');
  });

  it('rejects invalid ports', () => {
    for (const value of ['0', '65536', 'abc', '43.18', '-1']) {
      expect(parseError(['--port', value])).toBe(`Invalid --port: ${value}. Use a whole number from 1 to 65535.`);
    }
    expect(parseError([], { SWIPE_PORT: 'nope' })).toBe('Invalid SWIPE_PORT: nope. Use a whole number from 1 to 65535.');
  });

  it('rejects an ask timeout outside 10-600 whole seconds', () => {
    for (const value of ['0', '9', '601', 'abc', '1.5', '-30']) {
      expect(parseError(['--ask-timeout', value])).toBe(
        `Invalid --ask-timeout: ${value}. Use a whole number of seconds from 10 to 600.`,
      );
    }
    expect(parseError([], { SWIPE_ASK_TIMEOUT: '90000' })).toBe(
      'Invalid SWIPE_ASK_TIMEOUT: 90000. Use a whole number of seconds from 10 to 600.',
    );
  });

  it('rejects invalid pool sizes', () => {
    for (const value of ['0', '65', 'abc', '-2']) {
      expect(parseError(['--pool-size', value])).toBe(`Invalid --pool-size: ${value}. Use a whole number from 1 to 64.`);
    }
    expect(parseError([], { SWIPE_POOL_SIZE: '0' })).toBe('Invalid SWIPE_POOL_SIZE: 0. Use a whole number from 1 to 64.');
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
        mobbin: false,
        model: undefined,
        json: true,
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
      },
    });
  });

  it('defaults the root to the working directory', () => {
    const result = parseSubcommandArgs(['doctor'], {}, '/work');
    expect(result).toMatchObject({ ok: true, options: { command: 'doctor', root: '/work' } });
  });

  it('names the setting an invalid Metro port came from', () => {
    expect(parseSubcommandArgs(['doctor'], { SWIPE_METRO_PORT: 'abc' }, '/work')).toEqual({
      ok: false,
      error: 'Invalid SWIPE_METRO_PORT: abc. Use a whole number from 1 to 65535.',
    });
    expect(parseSubcommandArgs(['init', '--metro-port', 'x'], { SWIPE_METRO_PORT: '9000' }, '/work')).toEqual({
      ok: false,
      error: 'Invalid --metro-port: x. Use a whole number from 1 to 65535.',
    });
  });

  it.each([
    [['new', ''], 'new needs a target directory: expo-swipe new <dir>'],
    [['doctor', '--root', ''], '--root needs a value'],
    [['init', '--root', '', '--write'], '--root needs a value'],
  ])('refuses the empty path of an unset shell variable: %p', (argv, error) => {
    expect(parseSubcommandArgs(argv, {}, '/work')).toEqual({ ok: false, error });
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

  it('turns on the doctor Mobbin check with --mobbin or SWIPE_MOBBIN=1, and only for doctor', () => {
    expect(parseSubcommandArgs(['doctor', '--mobbin'], {}, '/work')).toMatchObject({ ok: true, options: { mobbin: true } });
    expect(parseSubcommandArgs(['doctor'], { SWIPE_MOBBIN: '1' }, '/work')).toMatchObject({ ok: true, options: { mobbin: true } });
    expect(parseSubcommandArgs(['doctor'], {}, '/work')).toMatchObject({ ok: true, options: { mobbin: false } });
    expect(parseSubcommandArgs(['init', '--mobbin'], {}, '/work')).toEqual({
      ok: false,
      error: 'Unknown option: --mobbin',
    });
  });

  it('parses mobbin login, status, logout and rejects a missing action', () => {
    const cases: Array<{ argv: string[]; expected: Record<string, unknown> }> = [
      { argv: ['mobbin', 'login'], expected: { command: 'mobbin', action: 'login', json: false } },
      { argv: ['mobbin', 'status'], expected: { command: 'mobbin', action: 'status', json: false } },
      { argv: ['mobbin', 'logout'], expected: { command: 'mobbin', action: 'logout', json: false } },
      { argv: ['mobbin', 'status', '--json'], expected: { command: 'mobbin', action: 'status', json: true } },
      { argv: ['mobbin', '--json', 'status'], expected: { command: 'mobbin', action: 'status', json: true } },
      { argv: ['mobbin', 'status', '--root', 'app'], expected: { command: 'mobbin', action: 'status', json: false } },
      { argv: ['mobbin', 'status', '--root=app'], expected: { command: 'mobbin', action: 'status', json: false } },
    ];
    for (const { argv, expected } of cases) {
      expect(parseSubcommandArgs(argv, {}, '/work')).toEqual({ ok: true, options: expected as never });
    }
  });

  it('rejects mobbin without a valid action or with options it does not take', () => {
    const cases: Array<{ argv: string[]; error: string }> = [
      { argv: ['mobbin'], error: 'Missing mobbin action: login, status or logout' },
      { argv: ['mobbin', '--json'], error: 'Missing mobbin action: login, status or logout' },
      { argv: ['mobbin', 'connect'], error: 'Unknown mobbin action: connect' },
      { argv: ['mobbin', 'login', 'status'], error: 'Unexpected argument: status' },
      { argv: ['mobbin', 'login', '--lan'], error: 'Unknown option: --lan' },
      { argv: ['mobbin', 'login', '--write'], error: 'Unknown option: --write' },
      { argv: ['mobbin', 'login', '--root'], error: '--root needs a value' },
    ];
    for (const { argv, error } of cases) {
      expect(parseSubcommandArgs(argv, {}, '/work')).toEqual({ ok: false, error });
    }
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

describe('parseSubcommandArgs new', () => {
  const WORK = '/work';
  const defaults: NewSubcommandOptions = {
    command: 'new',
    dir: '/work/my-app',
    prompt: undefined,
    model: undefined,
    install: true,
    dryRun: false,
    force: false,
  };

  it('parses a target directory with defaults, resolved against the working directory', () => {
    expect(parseSubcommandArgs(['new', 'my-app'], {}, WORK)).toEqual({ ok: true, options: defaults });
  });

  it('accepts an absolute target directory', () => {
    const result = parseSubcommandArgs(['new', '/elsewhere/app'], {}, WORK);
    expect(result).toEqual({ ok: true, options: { ...defaults, dir: '/elsewhere/app' } });
  });

  it.each([
    [['new', 'my-app', '--prompt', 'a habit tracker'], { prompt: 'a habit tracker' }],
    [['new', '--prompt=a habit tracker', 'my-app'], { prompt: 'a habit tracker' }],
    [['new', 'my-app', '--no-install'], { install: false }],
    [['new', 'my-app', '--dry-run'], { dryRun: true }],
    [['new', 'my-app', '--force'], { force: true }],
  ])('parses %p', (argv, overrides) => {
    expect(parseSubcommandArgs(argv, {}, WORK)).toEqual({ ok: true, options: { ...defaults, ...overrides } });
  });

  it('parses every flag together', () => {
    const result = parseSubcommandArgs(
      ['new', 'my-app', '--prompt', 'shop', '--no-install', '--dry-run', '--force'],
      {},
      WORK,
    );
    expect(result).toEqual({
      ok: true,
      options: { ...defaults, prompt: 'shop', install: false, dryRun: true, force: true },
    });
  });

  it('ignores SWIPE_ROOT, which belongs to the server', () => {
    const result = parseSubcommandArgs(['new', 'my-app'], { SWIPE_ROOT: '/env/app' }, WORK);
    expect(result).toEqual({ ok: true, options: defaults });
  });

  it.each([
    [['new'], 'new needs a target directory: expo-swipe new <dir>'],
    [['new', 'a', 'b'], 'Unexpected argument: b'],
    [['new', 'my-app', '--prompt'], '--prompt needs a value'],
    [['new', 'my-app', '--prompt='], '--prompt needs a value'],
    [['new', 'my-app', '--prompt', '--force'], '--prompt needs a value'],
    [['new', 'my-app', '--write'], 'Unknown option: --write'],
    [['new', 'my-app', '--root', 'x'], 'Unknown option: --root'],
    [['new', 'my-app', '--lan'], 'Unknown option: --lan'],
  ])('rejects %p', (argv, error) => {
    expect(parseSubcommandArgs(argv, {}, WORK)).toEqual({ ok: false, error });
  });

  it('keeps new-only flags out of the other subcommands', () => {
    for (const flag of ['--prompt', '--no-install', '--dry-run']) {
      expect(parseSubcommandArgs(['init', flag], {}, WORK).ok).toBe(false);
      expect(parseSubcommandArgs(['doctor', flag], {}, WORK).ok).toBe(false);
    }
  });
});

describe('--model', () => {
  it('reads --model, then SWIPE_MODEL, and leaves it unset otherwise', () => {
    const model = (argv: string[], env = {}) => {
      const parsed = parseCliArgs(argv, env, '/app');
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.options.model;
    };
    expect(model([])).toBeUndefined();
    expect(model([], { SWIPE_MODEL: 'sonnet' })).toBe('sonnet');
    expect(model(['--model', 'haiku'], { SWIPE_MODEL: 'sonnet' })).toBe('haiku');
    expect(model(['--model=qwen/qwen3-coder'])).toBe('qwen/qwen3-coder');
  });

  it('rejects a value that could be read as a claude flag', () => {
    expect(parseCliArgs(['--model', '-p'], {}, '/app')).toEqual({ ok: false, error: 'Invalid --model: -p' });
    expect(parseCliArgs([], { SWIPE_MODEL: '-p' }, '/app')).toEqual({ ok: false, error: 'Invalid SWIPE_MODEL: -p' });
  });

  it('works for doctor and new, but not init', () => {
    expect(parseSubcommandArgs(['doctor', '--model', 'haiku'], {}, '/app')).toMatchObject({ ok: true, options: { model: 'haiku' } });
    expect(parseSubcommandArgs(['new', 'shop', '--model', 'haiku'], {}, '/app')).toMatchObject({ ok: true, options: { model: 'haiku' } });
    expect(parseSubcommandArgs(['new', 'shop'], { SWIPE_MODEL: 'haiku' }, '/app')).toMatchObject({ ok: true, options: { model: 'haiku' } });
    expect(parseSubcommandArgs(['init', '--model', 'haiku'], {}, '/app')).toEqual({ ok: false, error: 'Unknown option: --model' });
  });
});

describe('subcommand usage in --help', () => {
  const VALUES: Record<string, string> = { '--root': 'app', '--metro-port': '8082', '--model': 'haiku', '--prompt': 'a timer' };
  const FLAGS = [
    ...['--root', '--metro-port', '--model', '--prompt', '--lan', '--remote', '--pr', '--mobbin', '--json'],
    ...['--write', '--force', '--no-install', '--dry-run'],
  ];

  it.each(['doctor', 'init', 'new shop'])('lists exactly the options %s accepts', (invocation) => {
    const command = invocation.split(' ');
    const usage = HELP_TEXT.split('\n').find((line) => line.trim().startsWith(`expo-swipe ${command[0]} `)) ?? '';
    const accepted = FLAGS.filter(
      (flag) => parseSubcommandArgs([...command, flag, ...(VALUES[flag] ? [VALUES[flag]] : [])], {}, CWD).ok,
    );
    expect([...usage.matchAll(/--[a-z-]+/g)].map(([flag]) => flag).sort()).toEqual(accepted.sort());
  });
});
