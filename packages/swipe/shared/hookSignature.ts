import { matchAt, scanSource, type ScannedSource } from './sourceScanner';

const IDENT_CHAR = /[\w$]/;
const MEMBER_CALL = /\(\s*0\s*,\s*[\w$]+(?:\.[\w$]+)*\.(use[A-Z][\w$]*)\s*\)\s*\(/y;
const HOOK_REFERENCE = /(?:[\w$]+\.)*(use[A-Z][\w$]*)\s*/y;
const SPACE = /\s*/y;

function normalizeArgs({ text, literals }: ScannedSource, start: number, end: number): string {
  let output = '';
  let i = start;
  while (i < end) {
    const literal = literals.get(i);
    output += literal ? literal.normalized : text[i].trim();
    i = literal ? literal.end : i + 1;
  }
  return output;
}

function findClosingParen({ text, literals }: ScannedSource, openIndex: number): number {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const literal = literals.get(i);
    if (literal) {
      i = literal.end;
      continue;
    }
    if (text[i] === '(') depth += 1;
    if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return text.length - 1;
}

// The index after each complete `<...>`, by the index it starts at. Read in one
// pass, because a source may hold thousands of < that never close.
function typeArgumentEnds({ text, literals, jsxStarts }: ScannedSource): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  const open: number[] = [];
  let i = 0;
  while (i < text.length) {
    const literal = literals.get(i);
    if (literal) {
      i = literal.end;
      continue;
    }
    if (jsxStarts.has(i)) open.length = 0;
    else if (text[i] === '<') open.push(i);
    else if (text[i] === '>' && text[i - 1] !== '=') {
      const start = open.pop();
      if (start !== undefined) ends.set(start, i + 1);
    }
    i += 1;
  }
  return ends;
}

type HookCall = { name: string; openIndex: number };

function memberCall({ text }: ScannedSource, index: number): HookCall | null {
  const match = matchAt(MEMBER_CALL, text, index);
  return match && { name: match[1], openIndex: index + match[0].length - 1 };
}

function directCall(scanned: ScannedSource, typeEnds: ReadonlyMap<number, number>, index: number): HookCall | null {
  const reference = matchAt(HOOK_REFERENCE, scanned.text, index);
  if (!reference) return null;
  const afterName = index + reference[0].length;
  const afterTypes = typeEnds.get(afterName) ?? afterName;
  const openIndex = afterTypes + matchAt(SPACE, scanned.text, afterTypes)![0].length;
  return scanned.text[openIndex] === '(' ? { name: reference[1], openIndex } : null;
}

export function hookSignature(source: string): string {
  const scanned = scanSource(source);
  const { text, literals } = scanned;
  const typeEnds = typeArgumentEnds(scanned);
  const calls: string[] = [];
  let i = 0;
  while (i < text.length) {
    const literal = literals.get(i);
    if (literal) {
      i = literal.end;
      continue;
    }
    const previous = i > 0 ? text[i - 1] : '';
    const startsToken = !IDENT_CHAR.test(previous) && previous !== '.';
    const call = startsToken ? (memberCall(scanned, i) ?? directCall(scanned, typeEnds, i)) : null;
    if (!call) {
      i += 1;
      continue;
    }
    const closeIndex = findClosingParen(scanned, call.openIndex);
    calls.push(`${call.name}(${normalizeArgs(scanned, call.openIndex + 1, closeIndex)})`);
    i = closeIndex + 1;
  }
  return calls.join('|');
}
