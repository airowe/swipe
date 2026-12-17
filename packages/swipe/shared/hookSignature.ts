const IDENT_CHAR = /[\w$]/;
const MEMBER_CALL = /^\(\s*0\s*,\s*[\w$]+(?:\.[\w$]+)*\.(use[A-Z][\w$]*)\s*\)\s*\(/;
const DIRECT_CALL =
  /^(?:[\w$]+\.)*(use[A-Z][\w$]*)\s*(?:<[^()]*>)?\s*\(/;

function isQuote(char: string): boolean {
  return char === "'" || char === '"' || char === '`';
}

function skipString(source: string, start: number): number {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length) {
    const char = source[i];
    if (char === '\\') {
      i += 2;
      continue;
    }
    if (quote === '`' && char === '$' && source[i + 1] === '{') {
      let depth = 1;
      i += 2;
      while (i < source.length && depth > 0) {
        const inner = source[i];
        if (isQuote(inner)) {
          i = skipString(source, i);
          continue;
        }
        if (inner === '{') depth += 1;
        if (inner === '}') depth -= 1;
        i += 1;
      }
      continue;
    }
    if (char === quote) return i + 1;
    i += 1;
  }
  return source.length;
}

function stripComments(source: string): string {
  let output = '';
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (isQuote(char)) {
      const end = skipString(source, i);
      output += source.slice(i, end);
      i = end;
      continue;
    }
    if (char === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    output += char;
    i += 1;
  }
  return output;
}

function decodeStringLiteral(raw: string): string {
  const quote = raw[0];
  const body = raw.slice(1, -1);
  let result = '';
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (char !== '\\') {
      result += char;
      continue;
    }
    const next = body[i + 1] ?? '';
    i += 1;
    if (next === 'n') result += '\n';
    else if (next === 't') result += '\t';
    else if (next === 'r') result += '\r';
    else if (next === quote || next === '\\' || next === '"' || next === "'") result += next;
    else result += next;
  }
  return result;
}

function normalizeArgs(args: string): string {
  let output = '';
  let i = 0;
  while (i < args.length) {
    const char = args[i];
    if (char === "'" || char === '"') {
      const end = skipString(args, i);
      const raw = args.slice(i, end);
      output += JSON.stringify(decodeStringLiteral(raw));
      i = end;
      continue;
    }
    if (char === '`') {
      const end = skipString(args, i);
      output += args.slice(i, end);
      i = end;
      continue;
    }
    if (/\s/.test(char)) {
      i += 1;
      continue;
    }
    output += char;
    i += 1;
  }
  return output;
}

function findClosingParen(source: string, openIndex: number): number {
  let depth = 0;
  let i = openIndex;
  while (i < source.length) {
    const char = source[i];
    if (isQuote(char)) {
      i = skipString(source, i);
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return source.length - 1;
}

export function hookSignature(source: string): string {
  const clean = stripComments(source);
  const calls: string[] = [];
  let i = 0;
  while (i < clean.length) {
    const char = clean[i];
    if (isQuote(char)) {
      i = skipString(clean, i);
      continue;
    }
    const previous = i > 0 ? clean[i - 1] : '';
    if (previous && (IDENT_CHAR.test(previous) || previous === '.')) {
      i += 1;
      continue;
    }
    const member = MEMBER_CALL.exec(clean.slice(i));
    if (member) {
      const openIndex = i + member[0].length - 1;
      const closeIndex = findClosingParen(clean, openIndex);
      calls.push(`${member[1]}(${normalizeArgs(clean.slice(openIndex + 1, closeIndex))})`);
      i = closeIndex + 1;
      continue;
    }
    const direct = DIRECT_CALL.exec(clean.slice(i));
    if (direct) {
      const openIndex = i + direct[0].length - 1;
      const closeIndex = findClosingParen(clean, openIndex);
      calls.push(`${direct[1]}(${normalizeArgs(clean.slice(openIndex + 1, closeIndex))})`);
      i = closeIndex + 1;
      continue;
    }
    i += 1;
  }
  return calls.join('|');
}
