import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { createSwipeServer } from './server';

type Files = Record<string, string>;

const CARD = 'src/components/Card.tsx';
const CARD_SOURCE = 'export function Card() { return null; }\n';
const NOT_FOUND = { status: 422, error: 'No parent file renders <Card>.', edited: {} };

const cleanup: Array<() => void> = [];

beforeEach(() => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  cleanup.push(() => log.mockRestore());
});

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function tempDir(files: Files): string {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-delete-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), source);
  }
  return dir;
}

const importing = (from: string, clause = '{ Card }') => `import ${clause} from '${from}';\n`;
const screen = (imports: string, jsx = '<Card />') => `${imports}export default () => <View>${jsx}</View>;\n`;
const parent = (from: string) => screen(importing(from));
const PARENT_AFTER = screen('', '');

async function deleteIn(root: string, files: Files, relativeFile = CARD, name = 'Card') {
  const server = createSwipeServer({ root, ask: () => Promise.reject(new Error('not used')) });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ relativeFile, name }),
  });
  const { file, error } = (await response.json()) as { file?: string; error?: string };
  const now = Object.keys(files).map((path) => [path, readFileSync(join(root, path), 'utf8')] as const);
  const edited: Files = Object.fromEntries(now.filter(([path, source]) => source !== files[path]));
  return { status: response.status, edited, ...(file ? { file } : {}), ...(error ? { error } : {}) };
}

function deleteCard(app: Files, relativeFile = CARD) {
  const files = { [relativeFile]: CARD_SOURCE, ...app };
  return deleteIn(tempDir(files), files, relativeFile);
}

const deletedFrom = (file: string, source = PARENT_AFTER) => ({ status: 200, file, edited: { [file]: source } });

describe('POST /delete finds the parent', () => {
  it.each([
    ['app/index.tsx', '../src/components/Card'],
    ['app/(tabs)/index.tsx', '../../src/components/Card'],
    ['App.tsx', './src/components/Card'],
    ['src/screens/Home.tsx', '../components/Card'],
    ['src/app/index.tsx', '../components/Card'],
    ['screens/Home.js', '../src/components/Card'],
  ])('in %s', async (file, from) => {
    expect(await deleteCard({ [file]: parent(from) })).toEqual(deletedFrom(file));
  });

  it('when the component is not under src either', async () => {
    const files = { 'app/index.tsx': parent('../components/Card') };
    expect(await deleteCard(files, 'components/Card.tsx')).toEqual(deletedFrom('app/index.tsx'));
  });

  it('in an app folder of a monorepo', async () => {
    const file = 'apps/mobile/app/index.tsx';
    const files = { [file]: parent('../../../packages/ui/src/Card') };
    expect(await deleteCard(files, 'packages/ui/src/Card.tsx')).toEqual(deletedFrom(file));
  });

  it('under src first when files inside and outside it render the component', async () => {
    const files = { 'app/index.tsx': parent('../src/components/Card'), 'src/screens/Home.tsx': parent('../components/Card') };
    expect(await deleteCard(files)).toEqual(deletedFrom('src/screens/Home.tsx'));
  });

  it.each([
    'src/components/Card.test.tsx',
    'src/components/Card.spec.tsx',
    'src/components/__tests__/Card.tsx',
    'src/components/Card.stories.tsx',
  ])('and not %s, which the app does not show', async (file) => {
    const from = file.includes('__tests__') ? '../Card' : './Card';
    const files = { [file]: parent(from), 'src/screens/Home.tsx': parent('../components/Card') };
    expect(await deleteCard(files)).toEqual(deletedFrom('src/screens/Home.tsx'));
  });

  it('in a story when nothing else renders the component', async () => {
    const file = 'src/components/Card.stories.tsx';
    expect(await deleteCard({ [file]: parent('./Card') })).toEqual(deletedFrom(file));
  });
});

describe('POST /delete does not search', () => {
  it.each([
    ['a test', 'src/components/Card.test.tsx', './Card'],
    ['node_modules', 'node_modules/kit/Page.tsx', '../../src/components/Card'],
    ['a build', 'build/Page.js', '../src/components/Card'],
    ['a web export', 'dist/Page.js', '../src/components/Card'],
    ['the iOS project', 'ios/Page.js', '../src/components/Card'],
    ['a hidden folder', '.cache/Page.tsx', '../src/components/Card'],
    ['a build under src', 'src/build/Page.js', '../components/Card'],
    ['a hidden folder under src', 'src/.cache/Page.tsx', '../components/Card'],
  ])('%s', async (_label, file, from) => {
    expect(await deleteCard({ [file]: parent(from) })).toEqual(NOT_FOUND);
  });

  it('the file of the component, which can render itself', async () => {
    const own = `import { Card as Self } from './Card';\nexport function Card() { return <View><Card /><Self /></View>; }\n`;
    expect(await deleteCard({ [CARD]: own })).toEqual(NOT_FOUND);
  });

  it('through a link that leaves the project', async () => {
    const root = tempDir({ [CARD]: CARD_SOURCE });
    const page = parent(join(root, 'src/components/Card'));
    const outside = tempDir({ 'Page.tsx': page });
    symlinkSync(outside, join(root, 'src/shared'));
    symlinkSync(join(outside, 'Page.tsx'), join(root, 'src/Page.tsx'));
    expect(await deleteIn(root, { [CARD]: CARD_SOURCE })).toEqual(NOT_FOUND);
    expect(readFileSync(join(outside, 'Page.tsx'), 'utf8')).toBe(page);
  });
});

describe('POST /delete follows the import', () => {
  const PATHS = `{\n  // aliases\n  "compilerOptions": { "strict": true, "paths": { "@/*": ["./*"], "~card": ["./src/components/Card"], } },\n}\n`;
  const INDEX = 'src/components/index.ts';

  it.each([
    ['a path alias', '@/src/components/Card', { 'tsconfig.json': PATHS }],
    ['an alias of one file', '~card', { 'tsconfig.json': PATHS }],
    ['an alias in jsconfig.json', '@/src/components/Card', { 'jsconfig.json': PATHS }],
    ['a base URL', 'components/Card', { 'tsconfig.json': `{ "compilerOptions": { "baseUrl": "src" } }` }],
    ['an index file', '../src/components', { [INDEX]: `export { Card } from './Card';\n` }],
    ['an index file that exports everything', '../src/components', { [INDEX]: `export * from './Row';\nexport * from './Card';\n`, 'src/components/Row.tsx': 'export const Row = 1;\n' }],
    ['an index file that imports first', '../src/components', { [INDEX]: `import { Card } from './Card';\nexport { Card };\n` }],
    ['an alias of an index file', '@/src/components', { 'tsconfig.json': PATHS, [INDEX]: `export { Card } from './Card';\n` }],
    ['the extension', '../src/components/Card.tsx', {}],
  ])('through %s', async (_label, from, files: Files) => {
    expect(await deleteCard({ ...files, 'app/index.tsx': parent(from) })).toEqual(deletedFrom('app/index.tsx'));
  });

  it('through the tsconfig.json closest to the parent', async () => {
    const file = 'apps/mobile/app/index.tsx';
    const files = {
      'tsconfig.json': `{ "compilerOptions": { "paths": { "@/*": ["./other/*"] } } }`,
      'apps/mobile/tsconfig.json': PATHS,
      [file]: parent('@/src/Card'),
    };
    expect(await deleteCard(files, 'apps/mobile/src/Card.tsx')).toEqual(deletedFrom(file));
  });

  it.each([
    ['a renamed import', '../src/components/Card', '{ Card as Tile }', {}],
    ['a renamed default import', '../src/components/Card', 'Tile', { [CARD]: 'export default function Card() { return null; }\n' }],
    ['a default export with no name', '../src/components/Card', 'Tile', { [CARD]: 'export default () => <View />;\n' }],
    ['a default export of the name', '../src/components/Card', 'Tile', { [CARD]: 'const Card = () => null;\nexport default Card;\n' }],
    ['a renamed export', '../src/components', '{ Tile }', { [INDEX]: `export { Card as Tile } from './Card';\n` }],
    ['a default export with a name in an index file', '../src/components', '{ Tile }', { [INDEX]: `export { default as Tile } from './Card';\n`, [CARD]: 'export default function Card() { return null; }\n' }],
  ])('to %s', async (_label, from, clause, files: Files) => {
    const page = screen(importing(from, clause), '<Tile />');
    expect(await deleteCard({ ...files, 'app/index.tsx': page })).toEqual(deletedFrom('app/index.tsx'));
  });

  it.each([
    ['another component of the same name', screen(`import type { CardProps } from './components/Card';\n${importing('./other/Card')}`)],
    ['a component of the same name in the parent', `import { cardHeight } from './components/Card';\nconst Card = () => null;\n${screen('')}`],
    ['another component of the same file', screen(importing('./components/Card', '{ Row as Card }'))],
    ['a package with the same name', screen(importing('Card'))],
  ])('and leaves %s alone', async (_label, page) => {
    const files = { [CARD]: `${CARD_SOURCE}export const Row = () => null;\n`, 'src/other/Card.tsx': CARD_SOURCE, 'src/Page.tsx': page };
    expect(await deleteCard(files)).toEqual(NOT_FOUND);
  });

  it('and stops at index files that export each other', async () => {
    const files = {
      'src/a/index.ts': `export * from '../b';\n`,
      'src/b/index.ts': `export * from '../a';\n`,
      'app/index.tsx': parent('../src/a'),
    };
    expect(await deleteCard(files)).toEqual(NOT_FOUND);
  });
});

describe('POST /delete writes only code that parses', () => {
  it.each([
    ['the usage', '{ Card }', '<Row icon=<Card /> />'],
    ['the import', 'Row, { Card } /* } */', '<Card /><Row />'],
  ])('and leaves the parent alone when it would not without %s', async (_label, clause, jsx) => {
    const page = screen(importing('../src/components/Card', clause), jsx);
    expect(await deleteCard({ 'app/index.tsx': page })).toEqual({
      status: 422,
      error: expect.stringMatching(/^Removing <Card> would leave code that does not parse, so nothing was changed: /),
      edited: {},
    });
  });
});
