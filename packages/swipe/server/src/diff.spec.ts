import { describe, expect, it } from 'bun:test';
import { unifiedDiff } from './diff';

describe('unifiedDiff', () => {
  it('returns an empty string for identical content', () => {
    expect(unifiedDiff('a/b.ts', 'one\ntwo\n', 'one\ntwo\n')).toBe('');
  });

  it('shows a single changed line with context', () => {
    const before = 'a\nb\nc\nd\ne\nf\ng\nh\n';
    const after = 'a\nb\nc\nd\nE\nf\ng\nh\n';
    const diff = unifiedDiff('src/x.ts', before, after);
    expect(diff).toContain('--- a/src/x.ts');
    expect(diff).toContain('+++ b/src/x.ts');
    expect(diff).toContain('@@');
    expect(diff).toContain('-e');
    expect(diff).toContain('+E');
    expect(diff).toContain(' d');
    expect(diff).not.toContain('-a');
  });

  it('shows a created file as all additions', () => {
    const diff = unifiedDiff('babel.config.js', null, 'line1\nline2\n');
    expect(diff).toContain('--- /dev/null');
    expect(diff).toContain('+++ b/babel.config.js');
    expect(diff).toContain('+line1');
    expect(diff).toContain('+line2');
  });

  it('handles a missing trailing newline', () => {
    const diff = unifiedDiff('x', 'a', 'b');
    expect(diff).toContain('-a');
    expect(diff).toContain('\\ No newline at end of file');
    expect(diff).toContain('+b');
  });
});
