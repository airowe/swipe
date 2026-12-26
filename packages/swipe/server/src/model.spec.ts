import { describe, expect, it } from 'bun:test';
import { isModelName, modelLabel, resolveModel } from './model';

describe('resolveModel', () => {
  it.each([
    [undefined, 'haiku'],
    ['auto', 'auto'],
    ['sonnet', 'sonnet'],
  ])('turns %p into %s', (requested, expected) => expect(resolveModel(requested)).toBe(expected));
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
