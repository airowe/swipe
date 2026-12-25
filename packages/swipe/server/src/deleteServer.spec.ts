import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { placeWriter } from '../../shared/usagePlace';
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

async function deleteIn(root: string, files: Files, relativeFile = CARD, usage?: unknown) {
  const server = createSwipeServer({ root, ask: () => Promise.reject(new Error('not used')) });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ relativeFile, name: 'Card', usage }),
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

// The place the Babel plugin records for the nth `tag` in a file.
function placeOf(files: Files, relativeFile: string, tag = '<Card', index = 0): string {
  const source = files[relativeFile];
  const starts = [...source.matchAll(new RegExp(`${tag}\\b`, 'g'))].map((match) => match.index);
  return placeWriter(relativeFile, source)(starts[index]);
}

const CARD_IMPORT = importing('../src/components/Card');
const HOME = 'app/index.tsx';
const SHOP = 'app/shop.tsx';

function tapped(app: Files, usage?: unknown) {
  const files = { [CARD]: CARD_SOURCE, ...app };
  return deleteIn(tempDir(files), files, CARD, usage);
}

const refused = (error: string) => ({ status: 422, error, edited: {} });

describe('POST /delete with two parents', () => {
  const app = { [HOME]: parent('../src/components/Card'), [SHOP]: parent('../src/components/Card') };

  it.each([HOME, SHOP])('edits %s when the tapped usage is there', async (file) => {
    expect(await tapped(app, placeOf(app, file))).toEqual(deletedFrom(file));
  });

  it('lists the files and changes nothing when the overlay does not say', async () => {
    expect(await tapped(app)).toEqual(
      refused(`2 files render <Card> and Swipe cannot tell which one you tapped, so nothing was changed: ${HOME}, ${SHOP}`),
    );
  });
});

describe('POST /delete with several usages in one parent', () => {
  const page = (...jsx: string[]) => screen(CARD_IMPORT, `<Text />${jsx.join('')}`);
  const app = { [HOME]: page('<Card a />', '{show && <Card b />}', '{ids.map((id) => <Card key={id} />)}') };

  it.each([
    ['first', 0, page('{show && <Card b />}', '{ids.map((id) => <Card key={id} />)}')],
    ['conditional', 1, page('<Card a />', '{show && null}', '{ids.map((id) => <Card key={id} />)}')],
    ['list', 2, page('<Card a />', '{show && <Card b />}', '{ids.map((id) => null)}')],
  ])('removes only the %s one', async (_label, index, after) => {
    expect(await tapped(app, placeOf(app, HOME, '<Card', index))).toEqual(deletedFrom(HOME, after));
  });

  it('says how many there are and changes nothing when the overlay does not say', async () => {
    expect(await tapped(app)).toEqual(
      refused(`${HOME} uses <Card> 3 times and Swipe cannot tell which one you tapped, so nothing was changed.`),
    );
  });

  it('counts usages under two names', async () => {
    const twoNames = { [HOME]: screen(importing('../src/components/Card', '{ Card, Card as Tile }'), '<Card /><Tile />') };
    expect(await tapped(twoNames)).toMatchObject({ status: 422, error: expect.stringContaining('2 times') });
    const after = screen(importing('../src/components/Card', '{ Card }'), '<Card />');
    expect(await tapped(twoNames, placeOf(twoNames, HOME, '<Tile'))).toEqual(deletedFrom(HOME, after));
  });

  it('refuses a place in an older version of the file', async () => {
    const place = placeOf(app, HOME, '<Card', 1);
    const now = { [HOME]: app[HOME].replace('<Card a />', '') };
    expect(await tapped(now, place)).toEqual(
      refused(`${HOME} uses <Card> 2 times and it has changed since the app loaded it (reload the app and tap again), so nothing was changed.`),
    );
  });
});

describe('POST /delete with one usage', () => {
  const app = { [HOME]: parent('../src/components/Card') };

  it('removes it when the file changed since the app loaded it', async () => {
    const place = placeWriter(HOME, 'something else')(3);
    expect(await tapped(app, place)).toEqual(deletedFrom(HOME));
  });

  it('removes it when no element starts at the place', async () => {
    expect(await tapped(app, placeWriter(HOME, app[HOME])(1))).toEqual(deletedFrom(HOME));
  });

  it('removes it from the other file when a story renders the component too', async () => {
    expect(await tapped({ ...app, 'src/Card.stories.tsx': parent('./components/Card') })).toEqual(deletedFrom(HOME));
  });
});

describe('POST /delete does not fall back to another usage', () => {
  const home = { [HOME]: parent('../src/components/Card') };

  it('when the tapped one is drawn by a file that does not name the component', async () => {
    const app = { ...home, 'src/registry.tsx': `export const Any = ({ type: Type }) => <Type />;\n` };
    expect(await tapped(app, placeOf(app, 'src/registry.tsx', '<Type'))).toEqual(
      refused('src/registry.tsx does not import <Card> and render it by name, so nothing was changed.'),
    );
  });

  it('when the tapped one has another name in the same file', async () => {
    const app = { [HOME]: screen(CARD_IMPORT, '<Card /><Any of={Card} />') };
    expect(await tapped(app, placeOf(app, HOME, '<Any'))).toEqual(
      refused(`The tapped component is not written as <Card> in ${HOME}, so nothing was changed.`),
    );
  });

  it('when the tapped one is in the file of the component', async () => {
    const app = { ...home, [CARD]: `${CARD_SOURCE}export const Pair = () => <Card />;\n` };
    expect(await tapped(app, placeOf(app, CARD))).toEqual(refused(`<Card> is used in its own file, ${CARD}, so nothing was changed.`));
  });
});

describe('POST /delete checks the place', () => {
  const app = { [HOME]: parent('../src/components/Card'), '.env': 'KEY=1\n' };

  it.each([
    ['null', null, 'usage must be a place the Swipe Babel plugin recorded'],
    ['an object', { relativeFile: HOME }, 'usage must be a place the Swipe Babel plugin recorded'],
    ['no position', HOME, 'usage must be a place the Swipe Babel plugin recorded'],
    ['a file outside the project', '../App.tsx:1:abc', 'usage: relativeFile must be inside the project root'],
    ['an absolute path', '/etc/hosts.ts:1:abc', 'usage: relativeFile must be inside the project root'],
    ['a package', 'node_modules/kit/index.tsx:1:abc', 'usage: relativeFile must be inside the project root'],
    ['a file that is not code', '.env:1:abc', 'usage: relativeFile must be a JavaScript or TypeScript source file'],
  ])('refuses %s', async (_label, usage, error) => {
    expect(await tapped(app, usage)).toEqual({ status: 400, error, edited: {} });
  });

  it('refuses a link to a file outside the project', async () => {
    const outside = tempDir({ 'Page.tsx': 'export {};\n' });
    const files = { [CARD]: CARD_SOURCE, ...app };
    const root = tempDir(files);
    symlinkSync(join(outside, 'Page.tsx'), join(root, 'app/link.tsx'));
    expect(await deleteIn(root, files, CARD, 'app/link.tsx:1:abc')).toMatchObject({ status: 400, edited: {} });
  });

  it('refuses a file that is not there', async () => {
    expect(await tapped(app, 'app/gone.tsx:1:abc')).toEqual(
      refused('app/gone.tsx does not import <Card> and render it by name, so nothing was changed.'),
    );
  });
});
