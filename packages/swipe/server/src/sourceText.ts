import type * as t from '@babel/types';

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

function nextLineAt(source: string, position: number): number {
  const newline = source.indexOf('\n', position);
  return newline === -1 ? source.length : newline + 1;
}

function isBlankLine(source: string, start: number): boolean {
  return start < source.length && source.slice(start, nextLineAt(source, start)).trim() === '';
}

// Removes the span with its lines when nothing else is on them, and one of the
// two blank lines that would then meet.
export function lineRemoval(source: string, start: number, end: number): TextEdit {
  const at = lineStartAt(source, start);
  const after = nextLineAt(source, end);
  if (`${source.slice(at, start)}${source.slice(end, after)}`.trim() !== '') return { at: start, end, text: '' };
  const followsBlank = at === 0 || isBlankLine(source, lineStartAt(source, at - 1));
  return { at, end: followsBlank && isBlankLine(source, after) ? nextLineAt(source, after) : after, text: '' };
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

type StatementHost = Pick<t.Program, 'body' | 'directives' | 'interpreter'>;

// Adds whole lines after the last import. In a file without imports they go
// after its directives ('use dom'), or first.
export function topLevelInsertion(program: StatementHost, source: string, lines: string): TextEdit {
  const imports = program.body.filter((statement) => statement.type === 'ImportDeclaration');
  const anchor = imports.at(-1) ?? program.directives.at(-1) ?? program.interpreter;
  if (!anchor) {
    const at = source.startsWith('\uFEFF') ? 1 : 0;
    return { at, end: at, text: `${lines}\n` };
  }
  const end = anchor.end!;
  const lineEnd = lineEndAt(source, end);
  return isBlankOrComment(source.slice(end, lineEnd))
    ? { at: lineEnd, end: lineEnd, text: `\n${lines}` }
    : { at: end, end, text: `\n${lines}\n` };
}

export function topLevelNames(program: Pick<t.Program, 'body'>): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      for (const specifier of statement.specifiers) names.add(specifier.local.name);
      continue;
    }
    const declaration =
      statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : statement;
    if (!declaration) continue;
    if ((declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') && declaration.id) {
      names.add(declaration.id.name);
    }
    if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) bindingNames(declarator.id, names);
    }
  }
  return names;
}

function bindingNames(pattern: t.Node, names: Set<string>): void {
  if (pattern.type === 'Identifier') names.add(pattern.name);
  else if (pattern.type === 'AssignmentPattern') bindingNames(pattern.left, names);
  else if (pattern.type === 'RestElement') bindingNames(pattern.argument, names);
  else if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements) if (element) bindingNames(element, names);
  } else if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties) {
      bindingNames(property.type === 'RestElement' ? property : property.value, names);
    }
  }
}
