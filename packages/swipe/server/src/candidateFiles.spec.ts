import { describe, expect, it } from 'bun:test';
import { parseCandidateFiles } from './candidateFiles';
import { parseCandidateFiles as reexported } from './appJobs';

const DEFAULT_FILE = 'src/components/Banner.tsx';

describe('parseCandidateFiles', () => {
  it('is re-exported from appJobs for existing callers', () => {
    expect(reexported).toBe(parseCandidateFiles);
  });

  it.each([
    [
      'a marker line before the fence',
      ['// file: src/components/Banner.tsx', '```tsx', 'export function Banner() { return null; }', '```'],
    ],
    [
      'a marker line inside the fence',
      ['```tsx', '// file: src/components/Banner.tsx', 'export function Banner() { return null; }', '```'],
    ],
    [
      'a marker with Windows separators',
      ['```tsx', '// file: src\\components\\Banner.tsx', 'export function Banner() { return null; }', '```'],
    ],
    [
      'a ./ prefixed marker',
      ['```tsx', '// file: ./src/components/Banner.tsx', 'export function Banner() { return null; }', '```'],
    ],
  ])('reads the file path from %s', (_label, lines) => {
    expect(parseCandidateFiles(lines.join('\n'), 'src/Other.tsx')).toEqual([
      { relativeFile: 'src/components/Banner.tsx', source: 'export function Banner() { return null; }' },
    ]);
  });

  it.each([
    ['a title attribute', '```tsx title="src/components/Banner.tsx"'],
    ['a colon path', '```tsx:src/components/Banner.tsx'],
    ['a language and trailing spaces', '```tsx   '],
    ['a dotted language with an attribute', '```c++ {1,3}'],
  ])('accepts a fence info string with %s and pairs the fences correctly', (_label, opening) => {
    const reply = [
      opening,
      '// file: src/components/Banner.tsx',
      'export function Banner() { return null; }',
      '```',
      opening.replace('Banner', 'Badge'),
      '// file: src/components/Badge.tsx',
      'export function Badge() { return null; }',
      '```',
    ].join('\n');
    expect(parseCandidateFiles(reply, DEFAULT_FILE)).toEqual([
      { relativeFile: 'src/components/Banner.tsx', source: 'export function Banner() { return null; }' },
      { relativeFile: 'src/components/Badge.tsx', source: 'export function Badge() { return null; }' },
    ]);
  });

  it('uses the default path for one unmarked block whose fence has an info string', () => {
    const reply = '```tsx title="Banner"\nexport function Banner() { return null; }\n```';
    expect(parseCandidateFiles(reply, DEFAULT_FILE)).toEqual([
      { relativeFile: DEFAULT_FILE, source: 'export function Banner() { return null; }' },
    ]);
  });

  it.each([
    ['two', 2],
    ['three', 3],
  ])('rejects %s fenced blocks with no file markers instead of keeping one', (_label, count) => {
    const reply = Array.from({ length: count }, (_, index) =>
      ['```tsx', `export const value${index} = ${index};`, '```'].join('\n'),
    ).join('\nAnd another:\n');
    expect(parseCandidateFiles(reply, DEFAULT_FILE)).toBe(
      `reply has ${count} code blocks but no "// file: <path>" markers`,
    );
  });

  it('uses the default path for one unmarked fenced block', () => {
    const reply = 'Sure:\n```tsx\nexport function Banner() { return null; }\n```\nDone.';
    expect(parseCandidateFiles(reply, DEFAULT_FILE)).toEqual([
      { relativeFile: DEFAULT_FILE, source: 'export function Banner() { return null; }' },
    ]);
  });

  const DUPLICATED = "import { useRef } from 'react';\nimport { useCallback, useRef } from 'react';\nexport const a = 1;";
  const MERGED = "import { useRef, useCallback } from 'react';\nexport const a = 1;";

  it.each([
    ['an unfenced reply', DUPLICATED],
    ['one unmarked fenced block', ['```tsx', DUPLICATED, '```'].join('\n')],
    ['a marked block', ['```tsx', `// file: ${DEFAULT_FILE}`, DUPLICATED, '```'].join('\n')],
  ])('merges duplicated imports in a code file from %s', (_label, reply) => {
    expect(parseCandidateFiles(reply, DEFAULT_FILE)).toEqual([{ relativeFile: DEFAULT_FILE, source: MERGED }]);
  });

  it('leaves files that are not code as written', () => {
    const json = "import { a } from 'x';\nimport { a } from 'x';";
    const reply = ['```json', '// file: src/data.json', json, '```', '```tsx', `// file: ${DEFAULT_FILE}`, DUPLICATED, '```'].join('\n');
    expect(parseCandidateFiles(reply, DEFAULT_FILE)).toEqual([
      { relativeFile: 'src/data.json', source: json },
      { relativeFile: DEFAULT_FILE, source: MERGED },
    ]);
  });

  it('returns the trimmed reply for the default path when there are no fences', () => {
    expect(parseCandidateFiles('\n  export const a = 1;\n\n', DEFAULT_FILE)).toEqual([
      { relativeFile: DEFAULT_FILE, source: 'export const a = 1;' },
    ]);
  });

  it.each([
    ['an empty reply', '   \n', DEFAULT_FILE, /empty/],
    ['an invalid default path', 'export const a = 1;', '../outside.tsx', /invalid file path/],
    ['a traversal marker', '// file: ../escape.ts\n```ts\nexport const a = 1;\n```', DEFAULT_FILE, /invalid file path/],
    ['an absolute marker', '// file: /abs.ts\n```ts\nexport const a = 1;\n```', DEFAULT_FILE, /invalid file path/],
    ['a Windows drive marker', '// file: C:/abs.ts\n```ts\nexport const a = 1;\n```', DEFAULT_FILE, /invalid file path/],
    [
      'a duplicate file',
      ['```ts', '// file: src/a.ts', 'export const a = 1;', '```', '```ts', '// file: src/a.ts', 'export const a = 2;', '```'].join('\n'),
      DEFAULT_FILE,
      /duplicate file in reply: src\/a\.ts/,
    ],
    ['an empty marked file', ['```ts', '// file: src/a.ts', '```'].join('\n'), DEFAULT_FILE, /empty file in reply: src\/a\.ts/],
  ])('returns an error string for %s', (_label, reply, defaultFile, expected) => {
    const result = parseCandidateFiles(reply, defaultFile);
    expect(typeof result).toBe('string');
    expect(result as string).toMatch(expected);
  });
});
