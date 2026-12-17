import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'bun:test';
import { createNexusPool, nexusStreamArgs } from './nexus';

type FakeChild = EventEmitter & {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  kill: () => void;
};

function fakeClaudeSpawn() {
  const children: FakeChild[] = [];
  let kills = 0;
  const spawnFn = ((_command: string, args: string[]) => {
    const child = new EventEmitter() as FakeChild;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {
      kills += 1;
    };
    let buffer = '';
    child.stdin.on('data', (chunk) => {
      buffer += chunk.toString();
      let index: number;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        const message = JSON.parse(line) as { message: { content: Array<{ text: string }> } };
        const text = message.message.content[0].text;
        const reply = text === 'Reply with OK' ? 'OK' : `result for ${text}`;
        child.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init' })}\n`);
        child.stdout.write(`${JSON.stringify({ type: 'result', result: reply })}\n`);
      }
    });
    children.push(child);
    void args;
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
  return { spawnFn, children, kills: () => kills };
}

describe('nexusStreamArgs', () => {
  it('runs claude in persistent stream-json mode on auto with no tools', () => {
    const args = nexusStreamArgs();
    expect(args).toContain('-p');
    expect(args).toContain('auto');
    expect(args).toContain('stream-json');
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
  });
});

describe('createNexusPool', () => {
  it('warms workers on start and answers a request from an idle worker', async () => {
    const fake = fakeClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 2, spawnFn: fake.spawnFn });
    await pool.ready();
    expect(fake.children).toHaveLength(2);
    const reply = await pool.ask('make it pop');
    expect(reply).toBe('result for make it pop');
    pool.close();
  });

  it('replaces a worker after a turn so each request starts fresh', async () => {
    const fake = fakeClaudeSpawn();
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn: fake.spawnFn });
    await pool.ready();
    await pool.ask('first');
    await pool.ask('second');
    expect(fake.children.length).toBeGreaterThanOrEqual(2);
    expect(fake.kills()).toBeGreaterThanOrEqual(1);
    pool.close();
  });

  it('rejects the turn when claude reports an error result', async () => {
    const spawnFn = (() => {
      const child = new EventEmitter() as FakeChild;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      let buffer = '';
      child.stdin.on('data', (chunk) => {
        buffer += chunk.toString();
        if (!buffer.includes('\n')) return;
        const text = JSON.parse(buffer.split('\n')[0]).message.content[0].text as string;
        buffer = '';
        const reply = text === 'Reply with OK' ? 'OK' : null;
        child.stdout.write(
          `${JSON.stringify({ type: 'result', is_error: reply === null, result: reply ?? 'boom' })}\n`,
        );
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const pool = createNexusPool({ cwd: '/project', size: 1, spawnFn });
    await pool.ready();
    await expect(pool.ask('bad')).rejects.toThrow(/boom/);
    pool.close();
  });
});
