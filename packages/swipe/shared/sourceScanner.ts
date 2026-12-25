// Hermes has no parser and Babel is not in the app bundle, so hook signatures
// are read with this scanner instead of a syntax tree.

export type Literal = {
  end: number;
  // The same for two literals that only differ in quotes or JSX spacing.
  normalized: string;
};

export type ScannedSource = {
  // The source with each comment replaced by a space.
  text: string;
  // Strings, template text, regular expressions and JSX text, by their start in `text`.
  literals: ReadonlyMap<number, Literal>;
  jsxStarts: ReadonlySet<number>;
};

type Piece = { text: string; normalized?: string; startsJsx?: true };

const SPACE = /\s+/y;
const COMMENT = /\/\/[^\n\r]*|\/\*[^]*?(?:\*\/|$)/y;
const STRING = /'(?:[^'\\\n\r]|\\(?:\r\n|[^]))*'|"(?:[^"\\\n\r]|\\(?:\r\n|[^]))*"/y;
const REGEX = /\/(?:[^/\\[\n\r]|\\.|\[(?:[^\]\\\n\r]|\\.)*\])+\/\w*/y;
const NUMBER = /\d[\w.]*/y;
const WORD = /[\w$\u0080-\uffff]+/y;
const OPERATOR = /=>|\.\.\.|\+\+|--|[!=]==?|[^]/y;
const JSX_OPEN = /<\s*([A-Za-z_$\u0080-\uffff][\w$.:\-\u0080-\uffff]*)?/y;
const JSX_CLOSE = /<\s*\/\s*([\w$.:\-\u0080-\uffff]*)\s*>/y;
const JSX_STRING = /'[^']*'|"[^"]*"/y;
const JSX_ATTRIBUTE_TEXT = /[\w$:\-=\u0080-\uffff]+/y;
const JSX_TEXT = /[^<{]+/y;
const JSX_TAG_END = /(\/\s*)?>/y;
const TEMPLATE_TEXT = /(?:[^`\\$]|\\[^]|\$(?!\{))*/y;

// Words that are followed by a value, so a / or < after them starts one.
const BEFORE_VALUE: ReadonlySet<string> = new Set([
  'await', 'case', 'default', 'delete', 'do', 'else', 'extends', 'in', 'instanceof', 'new', 'of', 'return', 'throw',
  'typeof', 'void', 'yield',
]);
const BEFORE_CONDITION: ReadonlySet<string> = new Set(['for', 'if', 'while', 'with']);
const BEFORE_BLOCK: ReadonlySet<string> = new Set([')', ';', '{', '}', '=>', '>', 'do', 'else', 'finally', 'try']);
const POSTFIX: ReadonlySet<string> = new Set(['!', '++', '--']);

export function matchAt(pattern: RegExp, source: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(source);
}

function decodeString(raw: string): string {
  const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r' };
  return raw.slice(1, -1).replace(/\\([^])/g, (_match, char: string) => escapes[char] ?? char);
}

// What the last token means for the one after it.
type CodeState = {
  previous: string;
  // The previous token ends a value, so a / divides and a < compares.
  afterValue: boolean;
  // For each open bracket, whether its closing one ends a value.
  brackets: boolean[];
};

function readWord(state: CodeState, word: string): void {
  const isProperty = state.previous === '.';
  state.afterValue = isProperty || !BEFORE_VALUE.has(word);
  state.previous = isProperty ? 'property' : word;
}

function readOperator(state: CodeState, operator: string): void {
  if (operator === '(') state.brackets.push(!BEFORE_CONDITION.has(state.previous));
  if (operator === '[') state.brackets.push(true);
  if (operator === '{') state.brackets.push(!state.afterValue && !BEFORE_BLOCK.has(state.previous));
  if (operator === ')' || operator === ']' || operator === '}') state.afterValue = state.brackets.pop() ?? true;
  else if (!POSTFIX.has(operator)) state.afterValue = false;
  state.previous = operator;
}

function createScanner(source: string) {
  const pieces: Piece[] = [];
  const failed = new Set<number>();

  // Runs a scan that may turn out to be wrong, such as reading a generic arrow
  // function as JSX, and forgets what it read when it fails.
  function attempt(start: number, scan: (start: number) => number): number {
    if (failed.has(start)) return -1;
    const mark = pieces.length;
    const end = scan(start);
    if (end === -1) {
      pieces.length = mark;
      failed.add(start);
    }
    return end;
  }

  function takeCode(pattern: RegExp, index: number): string | null {
    const text = matchAt(pattern, source, index)?.[0];
    if (!text) return null;
    pieces.push({ text });
    return text;
  }

  function takeLiteral(pattern: RegExp, index: number, normalize: (raw: string) => string): string | null {
    const text = matchAt(pattern, source, index)?.[0];
    if (!text) return null;
    pieces.push({ text, normalized: normalize(text) });
    return text;
  }

  function takeTrivia(index: number): number {
    const space = takeCode(SPACE, index);
    if (space) return index + space.length;
    const comment = matchAt(COMMENT, source, index)?.[0];
    if (!comment) return index;
    pieces.push({ text: ' ' });
    return index + comment.length;
  }

  // Each scan takes the index it starts at and returns the index after what it
  // read, or -1 when the source there is something else.

  function scanBraces(open: number): number {
    pieces.push({ text: '{' });
    const close = scanCode(open + 1, true);
    if (close === -1) return -1;
    pieces.push({ text: '}' });
    return close + 1;
  }

  function scanTemplate(start: number): number {
    pieces.push({ text: '`', normalized: '`' });
    let index = start + 1;
    while (index < source.length) {
      index += takeLiteral(TEMPLATE_TEXT, index, (raw) => raw)?.length ?? 0;
      if (source[index] === '`') {
        pieces.push({ text: '`', normalized: '`' });
        return index + 1;
      }
      if (source[index] !== '$') return -1;
      pieces.push({ text: '$', normalized: '$' });
      index = scanBraces(index + 1);
      if (index === -1) return -1;
    }
    return -1;
  }

  function scanTypeArguments(start: number): number {
    let depth = 0;
    let index = start;
    while (index < source.length) {
      const text =
        takeLiteral(STRING, index, (raw) => JSON.stringify(decodeString(raw))) ?? takeCode(OPERATOR, index)!;
      if (text === '<') depth += 1;
      if (text === '>') depth -= 1;
      index += text.length;
      if (depth === 0) return index;
    }
    return -1;
  }

  function scanAttribute(index: number): number {
    const char = source[index];
    if (char === '{') return scanBraces(index);
    if (char === '<') return attempt(index, scanJsx);
    const text =
      takeLiteral(JSX_STRING, index, (raw) => JSON.stringify(raw.slice(1, -1))) ?? takeCode(JSX_ATTRIBUTE_TEXT, index);
    return text ? index + text.length : -1;
  }

  function scanChildren(start: number, name: string): number {
    let index = start;
    while (index < source.length) {
      const close = matchAt(JSX_CLOSE, source, index);
      if (close) {
        if (close[1] !== name) return -1;
        pieces.push({ text: close[0] });
        return index + close[0].length;
      }
      if (source[index] === '{') index = scanBraces(index);
      else if (source[index] === '<') index = attempt(index, scanJsx);
      else index += takeLiteral(JSX_TEXT, index, (raw) => raw.replace(/\s+/g, ''))!.length;
      if (index === -1) return -1;
    }
    return -1;
  }

  function scanJsx(start: number): number {
    const [open, name = ''] = matchAt(JSX_OPEN, source, start)!;
    pieces.push({ text: open, startsJsx: true });
    let index = start + open.length;
    if (name && source[index] === '<') index = scanTypeArguments(index);
    while (index !== -1 && index < source.length) {
      const tagEnd = matchAt(JSX_TAG_END, source, index);
      if (tagEnd) {
        const [text, selfClosing] = tagEnd;
        pieces.push({ text });
        return selfClosing ? index + text.length : scanChildren(index + text.length, name);
      }
      const afterTrivia = takeTrivia(index);
      if (afterTrivia > index) index = afterTrivia;
      else if (name) index = scanAttribute(index);
      else return -1;
    }
    return -1;
  }

  function scanValue(index: number, afterValue: boolean): number {
    const char = source[index];
    if (char === '`') return attempt(index, scanTemplate);
    if (char === '<' && !afterValue) return attempt(index, scanJsx);
    const text =
      takeLiteral(STRING, index, (raw) => JSON.stringify(decodeString(raw))) ??
      (afterValue ? null : takeLiteral(REGEX, index, (raw) => raw)) ??
      takeCode(NUMBER, index);
    return text ? index + text.length : -1;
  }

  // With `inBraces`, stops at the } that closes the braces around the code.
  function scanCode(start: number, inBraces: boolean): number {
    const state: CodeState = { previous: '', afterValue: false, brackets: [] };
    let index = start;
    while (index < source.length) {
      if (inBraces && source[index] === '}' && state.brackets.length === 0) return index;
      const afterTrivia = takeTrivia(index);
      if (afterTrivia > index) {
        index = afterTrivia;
        continue;
      }
      const afterValue = scanValue(index, state.afterValue);
      if (afterValue !== -1) {
        state.previous = 'value';
        state.afterValue = true;
        index = afterValue;
        continue;
      }
      const word = takeCode(WORD, index);
      const token = word ?? takeCode(OPERATOR, index)!;
      if (word) readWord(state, word);
      else readOperator(state, token);
      index += token.length;
    }
    return inBraces ? -1 : index;
  }

  return { pieces, scanCode };
}

export function scanSource(source: string): ScannedSource {
  const { pieces, scanCode } = createScanner(source);
  scanCode(0, false);
  const literals = new Map<number, Literal>();
  const jsxStarts = new Set<number>();
  let text = '';
  for (const piece of pieces) {
    if (piece.normalized !== undefined) {
      literals.set(text.length, { end: text.length + piece.text.length, normalized: piece.normalized });
    }
    if (piece.startsJsx) jsxStarts.add(text.length);
    text += piece.text;
  }
  return { text, literals, jsxStarts };
}
