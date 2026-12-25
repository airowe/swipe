type Line = { text: string; noEol: boolean };

function splitLines(content: string | null): Line[] {
  if (content === null || content === '') return [];
  const noEol = !content.endsWith('\n');
  const body = noEol ? content : content.slice(0, -1);
  const lines = body.split('\n');
  return lines.map((text, index) => ({ text, noEol: noEol && index === lines.length - 1 }));
}

type Op = { kind: ' ' | '-' | '+'; line: Line };

const UNREACHED = 2 ** 30;

type Frontiers = {
  edits: number;
  // The first line of `before`, per diagonal (before line minus after line plus
  // `after.length`), from which the rest takes at most `edits` edits.
  at: (edits: number) => Int32Array;
};

function lineIds(before: readonly Line[], after: readonly Line[]): { a: Int32Array; b: Int32Array } {
  const ids = new Map<string, number>();
  const idOf = ({ text, noEol }: Line): number => {
    const key = `${noEol ? '-' : '+'}${text}`;
    const id = ids.get(key) ?? ids.size;
    ids.set(key, id);
    return id;
  };
  return { a: Int32Array.from(before, idOf), b: Int32Array.from(after, idOf) };
}

// Myers' greedy algorithm, run from the end of both files. It keeps one
// frontier in every `stride` and works the others out again when asked, so
// memory stays small for files with little in common.
function editFrontiers(a: Int32Array, b: Int32Array): Frontiers {
  const last = a.length - b.length;
  const stride = Math.ceil(Math.sqrt(a.length + b.length)) || 1;

  const advance = (frontier: Int32Array, edits: number): void => {
    const highest = Math.min(a.length, last + edits);
    const lowest = Math.max(-b.length, last - edits);
    for (let diagonal = lowest + ((lowest + last + edits) & 1); diagonal <= highest; diagonal += 2) {
      const slot = diagonal + b.length + 1;
      let x = edits === 0 ? a.length : Math.min(frontier[slot + 1] - 1, frontier[slot - 1]);
      x = Math.max(x, diagonal, 0);
      while (x > 0 && x > diagonal && a[x - 1] === b[x - diagonal - 1]) x -= 1;
      frontier[slot] = x;
    }
  };

  const frontier = new Int32Array(a.length + b.length + 3).fill(UNREACHED);
  const kept: Int32Array[] = [];
  let edits = -1;
  while (frontier[b.length + 1] !== 0) {
    edits += 1;
    advance(frontier, edits);
    if (edits % stride === 0) kept.push(frontier.slice());
  }

  let block = -1;
  let frontiers: Int32Array[] = [];
  const at = (wanted: number): Int32Array => {
    const wantedBlock = Math.floor(wanted / stride);
    if (wantedBlock !== block) {
      block = wantedBlock;
      frontiers = [kept[block]];
      for (let step = 1; step < stride && block * stride + step < edits; step += 1) {
        const next = frontiers[step - 1].slice();
        advance(next, block * stride + step);
        frontiers.push(next);
      }
    }
    return frontiers[wanted - block * stride];
  };
  return { edits, at };
}

// The shortest list of edits. Where deleting and adding first are equally
// short, it deletes first.
function shortestEdits(before: readonly Line[], after: readonly Line[]): Op[] {
  const { a, b } = lineIds(before, after);
  const { edits, at } = editFrontiers(a, b);
  const ops: Op[] = [];
  let left = edits;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ kind: ' ', line: before[i] });
      i += 1;
      j += 1;
      continue;
    }
    left -= 1;
    const deletes = j === b.length || (i < a.length && at(left)[i + 1 - j + b.length + 1] <= i + 1);
    if (deletes) {
      ops.push({ kind: '-', line: before[i] });
      i += 1;
    } else {
      ops.push({ kind: '+', line: after[j] });
      j += 1;
    }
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
  const ops = shortestEdits(a, b);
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
  let aStart = 0;
  let bStart = 0;
  let counted = 0;
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end);
    let aCount = 0;
    let bCount = 0;
    for (let i = counted; i < range.start; i += 1) {
      if (ops[i].kind !== '+') aStart += 1;
      if (ops[i].kind !== '-') bStart += 1;
    }
    counted = range.start;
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
