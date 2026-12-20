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
      },
    ]);
  });

  it('reports parse errors and does not start', () => {
    const { rt, stderr, started } = runtime();
    expect(runCli(['--port', 'nope'], rt)).toBe(1);
    expect(stderr[0]).toContain('port');
    expect(started).toEqual([]);
  });
});
