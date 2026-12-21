import { describe, expect, it } from 'bun:test';
import { CLAUDE_MISSING_MESSAGE, runCli, type CliRuntime } from './cli';
import type { StartServerOptions } from './main';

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
    start: (options) => started.push(options),
    ...overrides,
  };
  return { rt, stdout, stderr, started };
}

describe('runCli', () => {
  it('prints help without checking for claude', () => {
    const { rt, stdout, stderr, started } = runtime({ isExecutable: () => false });
    expect(runCli(['--help'], rt)).toBe(0);
    expect(stdout.join('\n')).toContain('--pool-size');
    expect(stderr).toEqual([]);
    expect(started).toEqual([]);
  });

  it('prints the version', () => {
    const { rt, stdout, started } = runtime();
    expect(runCli(['--version'], rt)).toBe(0);
    expect(stdout).toEqual(['0.1.0']);
    expect(started).toEqual([]);
  });

  it('exits with one clear line when claude is not on PATH', () => {
    const { rt, stdout, stderr, started } = runtime({ isExecutable: () => false });
    expect(runCli([], rt)).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([CLAUDE_MISSING_MESSAGE]);
    expect(CLAUDE_MISSING_MESSAGE).toContain('Claude Code');
    expect(CLAUDE_MISSING_MESSAGE).toContain('Fireworks Nexus');
    expect(CLAUDE_MISSING_MESSAGE).not.toContain('\n');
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
      },
    ]);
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

  it('reports parse errors and does not start', () => {
    const { rt, stderr, started } = runtime();
    expect(runCli(['--port', 'nope'], rt)).toBe(1);
    expect(stderr[0]).toContain('port');
    expect(started).toEqual([]);
  });
});
