export type TextEdit = { at: number; end: number; text: string };

export function eolOf(source: string): '\r\n' | '\n' {
  const newlines = source.split('\n').length - 1;
  const crlf = source.split('\r\n').length - 1;
  return crlf * 2 > newlines ? '\r\n' : '\n';
}

// Edits are written with \n and take the line endings of the file they go in.
// Edits at the same position end up in the order they are given.
export function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  const eol = eolOf(source);
  return [...edits]
    .reverse()
    .sort((a, b) => b.at - a.at)
    .reduce(
      (text, edit) => `${text.slice(0, edit.at)}${edit.text.replace(/\r?\n/g, eol)}${text.slice(edit.end)}`,
      source,
    );
}

export function lineStartAt(source: string, position: number): number {
  return source.lastIndexOf('\n', position - 1) + 1;
}

export function lineEndAt(source: string, position: number): number {
  const newline = source.indexOf('\n', position);
  if (newline === -1) return source.length;
  return source[newline - 1] === '\r' && newline > position ? newline - 1 : newline;
}

const BLANK_OR_COMMENT = /^[ \t]*(?:\/\*(?:(?!\*\/).)*\*\/[ \t]*)*(?:\/\/.*)?$/;

export function isBlankOrComment(text: string): boolean {
  return BLANK_OR_COMMENT.test(text);
}

// The first comma in [from, to) that is not inside a comment, or -1.
export function commaBetween(source: string, from: number, to: number): number {
  let index = from;
  while (index < to) {
    if (source.startsWith('//', index)) {
      index = lineEndAt(source, index);
    } else if (source.startsWith('/*', index)) {
      const close = source.indexOf('*/', index + 2);
      index = close === -1 ? to : close + 2;
    } else if (source[index] === ',') {
      return index;
    } else {
      index += 1;
    }
  }
  return -1;
}

// Gives generated text the byte order mark, line endings and final newline of
// the file it replaces.
export function matchFileFormat(original: string, next: string): string {
  const mark = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = next.replace(/^\uFEFF/, '').replace(/\r?\n/g, eolOf(original));
  if (!original.endsWith('\n')) return `${mark}${body.trimEnd()}`;
  return `${mark}${body}${body.endsWith('\n') ? '' : eolOf(original)}`;
}
