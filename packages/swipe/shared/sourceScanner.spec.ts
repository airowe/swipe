import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanSource } from './sourceScanner';

const CLIENT_DIR = join(import.meta.dir, '../client/src');
const CLIENT_FILES = readdirSync(CLIENT_DIR).filter((file) => /\.tsx?$/.test(file));
const LITERAL_TYPES: ReadonlySet<string> = new Set(['StringLiteral', 'RegExpLiteral', 'JSXText', 'TemplateElement']);
const TEMPLATE_MARKS: ReadonlySet<string> = new Set(['`', '$']);

function babelLiterals(source: string): string[] {
  const starts = new Map<number, number>();
  t.traverseFast(parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }), (node) => {
    if (LITERAL_TYPES.has(node.type) && node.end! > node.start!) starts.set(node.start!, node.end!);
  });
  return [...starts].sort(([a], [b]) => a - b).map(([start, end]) => source.slice(start, end));
}

function scannedLiterals(source: string): string[] {
  const { text, literals } = scanSource(source);
  return [...literals].map(([start, { end }]) => text.slice(start, end)).filter((raw) => !TEMPLATE_MARKS.has(raw));
}

describe('scanSource', () => {
  it.each(CLIENT_FILES)('finds the literals Babel finds in %s', (file) => {
    const source = readFileSync(join(CLIENT_DIR, file), 'utf8');
    expect(scannedLiterals(source)).toEqual(babelLiterals(source).filter((raw) => !TEMPLATE_MARKS.has(raw)));
  });

  it.each([
    ['an unterminated string', `const a = 'x\nconst b = 1;`],
    ['an unterminated template', 'const a = `x ${b\nconst c = 1;'],
    ['an unclosed element', `const a = <View>{b}\nconst c = 1;`],
    ['an unclosed comment', `const a = 1; /* x`],
    ['an unmatched bracket', `const a = 1; }) <`],
  ])('ends on %s', (_label, source) => {
    expect(scanSource(source).text.startsWith('const a = ')).toBe(true);
  });
});
