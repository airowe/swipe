import { describe, expect, it } from 'bun:test';
import { warmCompiler } from './warmCompiler';

describe('warmCompiler', () => {
  it('runs a component through every validation step, including the compiler', () => {
    const result = warmCompiler();
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.compiled).toContain('exports.Sample');
  });
});
