import { describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

describe('unifiedDiff as a patch', () => {
  it.each([
    ['only the final newline is added', 'a\nb', 'a\nb\n'],
    ['only the final newline is removed', 'a\nb\n', 'a\nb'],
    ['lines follow a last line without a newline', 'a\nb', 'a\nb\nc\n'],
    ['the last line is dropped', 'a\nb\n', 'a'],
    ['both files have no final newline', 'a\nb', 'c\nb'],
  ])('applies with git when %s', (_label, before, after) => {
    const dir = mkdtempSync(join(tmpdir(), 'swipe-diff-'));
    try {
      writeFileSync(join(dir, 'x.txt'), before);
      execFileSync('git', ['apply', '-'], { cwd: dir, input: unifiedDiff('x.txt', before, after), stdio: 'pipe' });
      expect(readFileSync(join(dir, 'x.txt'), 'utf8')).toBe(after);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
