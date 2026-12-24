type Line = { text: string; noEol: boolean };

function splitLines(content: string | null): Line[] {
  if (content === null || content === '') return [];
  const noEol = !content.endsWith('\n');
  const body = noEol ? content : content.slice(0, -1);
  const lines = body.split('\n');
  return lines.map((text, index) => ({ text, noEol: noEol && index === lines.length - 1 }));
}

type Op = { kind: ' ' | '-' | '+'; line: Line };

function sameLine(a: Line, b: Line): boolean {
  return a.text === b.text && a.noEol === b.noEol;
}

function lcsOps(before: Line[], after: Line[]): Op[] {
  const n = before.length;
  const m = after.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] =
        sameLine(before[i], after[j])
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (sameLine(before[i], after[j])) {
      ops.push({ kind: ' ', line: before[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      ops.push({ kind: '-', line: before[i] });
      i += 1;
    } else {
      ops.push({ kind: '+', line: after[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ kind: '-', line: before[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ kind: '+', line: after[j] });
    j += 1;
  }
  return ops;
}

function formatLine(prefix: string, line: Line): string {
  return `${prefix}${line.text}${line.noEol ? '\n\\ No newline at end of file' : ''}`;
}

export function unifiedDiff(path: string, before: string | null, after: string): string {
  const a = splitLines(before);
  const b = splitLines(after);
  if (before === after) return '';
  const ops = lcsOps(a, b);
  if (!ops.some((op) => op.kind !== ' ')) return '';

  const context = 3;
  const changed = ops.map((op, index) => (op.kind === ' ' ? -1 : index)).filter((i) => i >= 0);
  if (changed.length === 0) return '';
  const ranges: Array<{ start: number; end: number }> = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length, index + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }

  const out: string[] = [`--- ${before === null ? '/dev/null' : `a/${path}`}`, `+++ b/${path}`];
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end);
    let aStart = 0;
    let bStart = 0;
    let aCount = 0;
    let bCount = 0;
    for (let i = 0; i < range.start; i += 1) {
      if (ops[i].kind !== '+') aStart += 1;
      if (ops[i].kind !== '-') bStart += 1;
    }
    for (const op of slice) {
      if (op.kind !== '+') aCount += 1;
      if (op.kind !== '-') bCount += 1;
    }
    const aFrom = aCount === 0 ? aStart : aStart + 1;
    const bFrom = bCount === 0 ? bStart : bStart + 1;
    const aHeader = aCount === 1 ? `${aFrom}` : `${aFrom},${aCount}`;
    const bHeader = bCount === 1 ? `${bFrom}` : `${bFrom},${bCount}`;
    out.push(`@@ -${aHeader} +${bHeader} @@`);
    for (const op of slice) out.push(formatLine(op.kind, op.line));
  }
  return `${out.join('\n')}\n`;
}
