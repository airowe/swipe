import { describe, expect, it } from 'bun:test';
import { DEFAULT_CLAUDE_MODEL, isModelName, modelLabel, NEXUS_MODEL, resolveModel } from './model';
import type { RunnerResult } from './prMode';

const ROOT = '/apps/shop';

function nexusStatus(result: RunnerResult) {
  const calls: string[] = [];
  return {
    calls,
    run: async (cmd: string, args: string[]) => {
      calls.push([cmd, ...args].join(' '));
      return result;
    },
  };
}

describe('resolveModel', () => {
  it('uses the requested model without asking Nexus', async () => {
    const nexus = nexusStatus({ code: 0, stdout: 'Connection: on\n', stderr: '' });
    expect(await resolveModel({ requested: 'sonnet', cwd: ROOT, run: nexus.run })).toBe('sonnet');
    expect(nexus.calls).toEqual([]);
  });

  it.each([
    ['Nexus is on', { code: 0, stdout: 'Claude Code\nConnection: on\nModel: auto\n', stderr: '' }, NEXUS_MODEL],
    ['Nexus is off', { code: 0, stdout: 'Connection: off\n', stderr: '' }, DEFAULT_CLAUDE_MODEL],
    ['nexus is not installed', { code: 127, stdout: '', stderr: 'not found' }, DEFAULT_CLAUDE_MODEL],
    ['the status command fails', { code: 1, stdout: 'Connection: on\n', stderr: '' }, DEFAULT_CLAUDE_MODEL],
  ])('picks a model when %s', async (_name, result, expected) => {
    const nexus = nexusStatus(result);
    expect(await resolveModel({ requested: undefined, cwd: ROOT, run: nexus.run })).toBe(expected);
    expect(nexus.calls).toEqual(['nexus claude status']);
  });
});

describe('isModelName', () => {
  it.each(['auto', 'haiku', 'claude-haiku-5-5', 'qwen/qwen3-coder:free', 'qwen3-coder:30b', 'opus[1m]', 'apple'])(
    'accepts %s',
    (name) => expect(isModelName(name)).toBe(true),
  );
  it.each(['', '-p', '--tools', 'two words', 'a;b', '$(id)'])('rejects %p', (name) =>
    expect(isModelName(name)).toBe(false),
  );
});

describe('modelLabel', () => {
  it.each([
    ['auto', 'Nexus pool'],
    ['haiku', 'Claude Code (haiku)'],
    ['apple', "Apple's on-device model"],
  ])('names %s', (model, label) => expect(modelLabel(model)).toBe(label));
});
