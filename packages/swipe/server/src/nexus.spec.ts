import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'bun:test';
import { askNexus, nexusArgs } from './nexus';

type FakeChild = EventEmitter & {
  stdout: PassThrough;
  stderr: PassThrough;
  kill: () => void;
};

function fakeSpawn(result: { code: number | null; stdout?: string; stderr?: string }) {
  const calls: Array<{ command: string; args: string[]; options: unknown }> = [];
  const spawnFn = ((command: string, args: string[], options: unknown) => {
    calls.push({ command, args, options });
    const child = new EventEmitter() as FakeChild;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      child.stdout.write(result.stdout ?? '');
      child.stderr.write(result.stderr ?? '');
      child.emit('close', result.code);
    });
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
  return { spawnFn, calls };
}

describe('nexusArgs', () => {
  it('runs claude print mode on auto with no tools and strict MCP config', () => {
    const args = nexusArgs('do the thing');
    expect(args).toEqual([
      '-p',
      '--model',
      'auto',
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--no-chrome',
      '--disable-slash-commands',
      '--',
      'do the thing',
    ]);
  });
});

describe('askNexus', () => {
  it('returns trimmed stdout on success', async () => {
    const { spawnFn, calls } = fakeSpawn({ code: 0, stdout: '  hello  \n' });
    const reply = await askNexus('prompt', { cwd: '/project', spawnFn });
    expect(reply).toBe('hello');
    expect(calls[0].command).toBe('claude');
    expect(calls[0].args).toEqual(nexusArgs('prompt'));
    expect(calls[0].options).toMatchObject({ cwd: '/project' });
  });

  it('rejects with stderr when claude exits non-zero', async () => {
    const { spawnFn } = fakeSpawn({ code: 1, stderr: 'gateway said no' });
    await expect(askNexus('prompt', { cwd: '/project', spawnFn })).rejects.toThrow(/gateway said no/);
  });

  it('rejects when claude times out', async () => {
    const spawnFn = (() => {
      const child = new EventEmitter() as FakeChild;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    await expect(
      askNexus('prompt', { cwd: '/project', spawnFn, timeoutMs: 10 }),
    ).rejects.toThrow(/timed out/i);
  });
});
