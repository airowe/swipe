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

type ReferenceOp = { kind: ' ' | '-' | '+'; text: string };

// The quadratic table the diff was first written with. The faster version has to pick the same lines.
function referenceOps(before: readonly string[], after: readonly string[]): ReferenceOp[] {
  const table = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const ops: ReferenceOp[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      ops.push({ kind: ' ', text: before[i] });
      i += 1;
      j += 1;
    } else if (j === after.length || (i < before.length && table[i + 1][j] >= table[i][j + 1])) {
      ops.push({ kind: '-', text: before[i] });
      i += 1;
    } else {
      ops.push({ kind: '+', text: after[j] });
      j += 1;
    }
  }
  return ops;
}

function referenceDiff(path: string, before: readonly string[], after: readonly string[]): string {
  const ops = referenceOps(before, after);
  const shown = ops.map((_op, index) => ops.slice(Math.max(0, index - 3), index + 4).some(({ kind }) => kind !== ' '));
  const out = [`--- a/${path}`, `+++ b/${path}`];
  let start = shown.indexOf(true);
  while (start !== -1) {
    const length = shown.slice(start).indexOf(false);
    const end = length === -1 ? ops.length : start + length;
    const side = (kind: string) => {
      const from = ops.slice(0, start).filter((op) => op.kind !== kind).length;
      const count = ops.slice(start, end).filter((op) => op.kind !== kind).length;
      return `${count === 0 ? from : from + 1}${count === 1 ? '' : `,${count}`}`;
    };
    out.push(`@@ -${side('+')} +${side('-')} @@`, ...ops.slice(start, end).map(({ kind, text }) => `${kind}${text}`));
    start = shown.indexOf(true, end);
  }
  return `${out.join('\n')}\n`;
}

// A small repeatable generator, so a failure can be run again.
function random(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * limit);
  };
}

describe('unifiedDiff against the quadratic reference', () => {
  const SEEDS = 1500;
  const MAX_LINES = 24;

  function edited(lines: readonly string[], next: (limit: number) => number, alphabet: number): string[] {
    return lines.flatMap((line) => {
      const roll = next(6);
      if (roll === 0) return [];
      if (roll === 1) return [`${next(alphabet)}`];
      return roll === 2 ? [line, `${next(alphabet)}`] : [line];
    });
  }

  it('gives the same output for random files', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const next = random(seed);
      const alphabet = 2 + next(12);
      const lines = () => Array.from({ length: next(MAX_LINES) }, () => `${next(alphabet)}`);
      const before = lines();
      const after = seed % 2 === 0 ? edited(before, next, alphabet) : lines();
      if (before.length === 0 || after.length === 0 || before.join() === after.join()) continue;
      const text = (side: readonly string[]) => `${side.join('\n')}\n`;
      expect(unifiedDiff('x', text(before), text(after)), `seed ${seed}`).toBe(referenceDiff('x', before, after));
    }
  });
});

describe('unifiedDiff on large files', () => {
  const LINES = 60_000;
  const before = Array.from({ length: LINES }, (_line, index) => `line ${index}`);

  it('diffs scattered edits', () => {
    const after = before.map((line, index) => (index % 500 === 250 ? `${line} edited` : line));
    const diff = unifiedDiff('x', `${before.join('\n')}\n`, `${after.join('\n')}\n`);
    expect(diff.match(/^@@/gm)).toHaveLength(LINES / 500);
    expect(diff).toContain('@@ -248,7 +248,7 @@\n line 247\n line 248\n line 249\n-line 250\n+line 250 edited\n line 251');
  });

  it('diffs a file with nothing in common', () => {
    const rewritten = before.slice(0, 5000).map((line) => `${line} edited`);
    const diff = unifiedDiff('x', `${before.slice(0, 5000).join('\n')}\n`, `${rewritten.join('\n')}\n`);
    expect(diff.split('\n').slice(2, 5)).toEqual(['@@ -1,5000 +1,5000 @@', '-line 0', '-line 1']);
    expect(diff.split('\n').at(-2)).toBe('+line 4999 edited');
  });
});
