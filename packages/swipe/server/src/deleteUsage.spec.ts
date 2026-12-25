import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { findUsageFile, removeComponentUsages } from './deleteUsage';

const LIST = `import { View } from 'react-native';
import { ProductCard } from '../components/ProductCard';

export function Shop({ items }: { items: { id: string }[] }) {
  return (
    <View>
      {items.map((item) => (
        <ProductCard key={item.id} item={item} />
      ))}
    </View>
  );
}
`;

const DIRECT = `import { View, Text } from 'react-native';
import { ProductCard } from '../components/ProductCard';

export function Page({ show }: { show: boolean }) {
  return (
    <View>
      <Text>Hello</Text>
      <ProductCard />
      {show && <ProductCard />}
    </View>
  );
}
`;

describe('removeComponentUsages', () => {
  it('replaces a component rendered inside a list callback with null so every item disappears', () => {
    const result = removeComponentUsages(LIST, 'ProductCard');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.removed).toBe(1);
    expect(result.source).toContain('items.map((item) => (');
    expect(result.source).toContain('null');
    expect(result.source).not.toContain('<ProductCard');
    expect(result.source).not.toContain("import { ProductCard }");
  });

  it('removes direct JSX children and conditional usages', () => {
    const result = removeComponentUsages(DIRECT, 'ProductCard');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.removed).toBe(2);
    expect(result.source).not.toContain('<ProductCard');
    expect(result.source).toContain('<Text>Hello</Text>');
    expect(result.source).toContain('{show && null}');
  });

  it('reports when the component is not rendered in the file', () => {
    const result = removeComponentUsages(DIRECT, 'OtherThing');
    expect(result).toEqual({ ok: false, reason: 'OtherThing is not rendered in this file' });
  });

  it('leaves the rest of the file untouched and keeps it parseable', () => {
    const result = removeComponentUsages(DIRECT, 'ProductCard');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const again = removeComponentUsages(result.source, 'ProductCard');
    expect(again.ok).toBe(false);
  });
});

describe('removeComponentUsages tidies up', () => {
  const remove = (source: string, name = 'Card'): string => {
    const result = removeComponentUsages(source, name);
    if (!result.ok) throw new Error(result.reason);
    return result.source;
  };
  const page = (imports: string, jsx: string, rest = '') =>
    `${imports}\n\nexport function Page() {\n  return (\n    <View>\n${jsx}\n    </View>\n  );\n}\n${rest}`;
  const VIEW = `import { View, Text } from 'react-native';`;
  const TEXT = `      <Text>Hello</Text>`;

  it.each([
    ['on its own line', `${TEXT}\n      <Card />`],
    ['over several lines', `${TEXT}\n      <Card\n        title="x"\n      />`],
    ['first in its parent', `      <Card />\n${TEXT}`],
  ])('leaves no blank line for a usage %s', (_label, jsx) => {
    expect(remove(page(`${VIEW}\nimport { Card } from './Card';`, jsx))).toBe(page(VIEW, TEXT));
  });

  it('keeps one of the blank lines around a usage', () => {
    const source = page(`${VIEW}\nimport { Card } from './Card';`, `${TEXT}\n\n      <Card />\n\n${TEXT}`);
    expect(remove(source)).toBe(page(VIEW, `${TEXT}\n\n${TEXT}`));
  });

  it('keeps what shares the line with the usage', () => {
    const source = page(`${VIEW}\nimport { Card } from './Card';`, `      <Text>a</Text> <Card />`);
    expect(remove(source)).toBe(page(VIEW, `      <Text>a</Text> `));
  });

  it('leaves no blank line at the top when the only import goes', () => {
    const body = (jsx: string) => `export const Page = () => (\n  <>\n${jsx}    <b />\n  </>\n);\n`;
    expect(remove(`import { Card } from './Card';\n\n${body('    <Card />\n')}`)).toBe(body(''));
  });

  it('keeps the spaces of text next to the usage', () => {
    const source = page(`${VIEW}\nimport { Card } from './Card';`, `      <Text>{a}<Card /> b</Text>`);
    expect(remove(source)).toBe(page(VIEW, `      <Text>{a} b</Text>`));
  });

  it('keeps Windows line endings', () => {
    const source = page(`${VIEW}\nimport { Card } from './Card';`, `${TEXT}\n      <Card />`).replace(/\n/g, '\r\n');
    expect(remove(source)).toBe(page(VIEW, TEXT).replace(/\n/g, '\r\n'));
  });

  it.each([
    ['a default import', `import Card from './Card';`, null],
    ['a renamed import', `import { Tile as Card } from './Card';`, null],
    ['the first name', `import { Card, Row } from './Card';`, `import { Row } from './Card';`],
    ['the last name', `import { Row, Card } from './Card';`, `import { Row } from './Card';`],
    ['a middle name', `import { A, Card, B } from './Card';`, `import { A, B } from './Card';`],
    ['a name on its own line', `import {\n  Row,\n  Card,\n} from './Card';`, `import {\n  Row,\n} from './Card';`],
    ['a default next to names', `import Card, { Row } from './Card';`, `import { Row } from './Card';`],
    ['the only name next to a default', `import Row, { Card } from './Card';`, `import Row from './Card';`],
    ['a default next to a namespace', `import Card, * as rows from './Card';`, `import * as rows from './Card';`],
  ])('removes %s that nothing uses any more', (_label, before, after) => {
    const imports = (line: string | null) => (line ? `${VIEW}\n${line}` : VIEW);
    expect(remove(page(imports(before), `${TEXT}\n      <Card />`))).toBe(page(imports(after), TEXT));
  });

  it.each([
    ['a type', `type Props = React.ComponentProps<typeof Card>;\n`],
    ['a re-export', `export { Card };\n`],
    ['a default export', `export default Card;\n`],
    ['a value', `const card = Card;\n`],
    ['a member tag', `const header = <Card.Header />;\n`],
    ['a type name', `type Item = Card;\n`],
    ['a computed key', `const label = names[Card];\n`],
  ])('keeps the import while %s uses it', (_label, rest) => {
    const imports = `${VIEW}\nimport { Card } from './Card';`;
    expect(remove(page(imports, `${TEXT}\n      <Card />`, rest))).toBe(page(imports, TEXT, rest));
  });

  it('does not count a property or a string with the same name as a use', () => {
    const rest = `const map = { Card: 'Card' };\nmap.Card;\nconst row = <Row Card />;\n`;
    expect(remove(page(`${VIEW}\nimport { Card } from './Card';`, `${TEXT}\n      <Card />`, rest))).toBe(page(VIEW, TEXT, rest));
  });

  it('keeps an import that was unused before the delete', () => {
    const imports = `${VIEW}\nimport { Row } from './Row';`;
    expect(remove(page(`${imports}\nimport { Card } from './Card';`, `${TEXT}\n      <Card />`))).toBe(page(imports, TEXT));
  });

  it('removes nothing from a component declared in the same file', () => {
    const rest = `function Card() { return null; }\n`;
    expect(remove(page(VIEW, `${TEXT}\n      <Card />`, rest))).toBe(page(VIEW, TEXT, rest));
  });
});

describe('findUsageFile', () => {
  const PAGE = (from: string) => `import { Card } from '${from}';\nexport const Page = () => <View><Card /></View>;\n`;

  it.each([
    ['the file that renders the component', 'src/Page.tsx', './components/Card', 'src/Page.tsx'],
    ['nothing for another component of the same name', 'src/Page.tsx', './other/Card', null],
    ['nothing in a package copied under src', 'src/node_modules/kit/Page.tsx', '../../components/Card', null],
  ])('finds %s', async (_label, file, from, expected) => {
    const root = mkdtempSync(join(tmpdir(), 'swipe-usage-'));
    try {
      for (const [path, source] of [
        ['src/components/Card/index.tsx', 'export const Card = () => null;\n'],
        [file, PAGE(from)],
      ]) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), source);
      }
      expect(await findUsageFile(root, 'src/components/Card/index.tsx', 'Card')).toBe(expected);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
