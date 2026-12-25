import { describe, expect, it } from 'bun:test';
import { jsxNameAt, parseSource, removeUsage, usagesOf } from './deleteUsage';

const startsOf = (source: string, name: string) => usagesOf(parseSource(source), name).map(({ start }) => start);

function removeNth(source: string, name: string, index = 0) {
  return removeUsage(source, { name, start: startsOf(source, name)[index] });
}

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

describe('removeUsage', () => {
  it('replaces a component rendered inside a list callback with null so every item disappears', () => {
    expect(removeNth(LIST, 'ProductCard')).toEqual({
      ok: true,
      source: LIST.replace(`import { ProductCard } from '../components/ProductCard';\n`, '').replace('<ProductCard key={item.id} item={item} />', 'null'),
    });
  });

  it.each([
    ['the direct child', 0, '      <ProductCard />\n', ''],
    ['the conditional one', 1, '{show && <ProductCard />}', '{show && null}'],
  ])('removes only %s and keeps the import the other one needs', (_label, index, before, after) => {
    expect(removeNth(DIRECT, 'ProductCard', index)).toEqual({ ok: true, source: DIRECT.replace(before, after) });
  });

  it('removes the import with the last usage', () => {
    const once = removeNth(DIRECT, 'ProductCard');
    const twice = once.ok ? removeNth(once.source, 'ProductCard') : once;
    expect(twice.ok && twice.source).not.toContain('ProductCard');
  });

  it.each([
    ['another position', 'ProductCard', 1],
    ['another name', 'OtherThing', DIRECT.indexOf('<ProductCard')],
  ])('refuses %s', (_label, name, start) => {
    expect(removeUsage(DIRECT, { name, start })).toEqual({ ok: false, reason: `${name} is not rendered there` });
  });

  it('refuses a file that does not parse', () => {
    expect(removeUsage('const = <Card />', { name: 'Card', start: 8 })).toEqual({ ok: false, reason: expect.stringMatching(/^parse: /) });
  });
});

describe('usages in a file', () => {
  const NESTED = `const page = <Card icon={<Card />}><Card /><UI.Card /><Row /></Card>;`;

  it('counts nested ones and not those of a namespace', () => {
    expect(startsOf(NESTED, 'Card')).toEqual([13, 25, 35]);
  });

  it.each([
    [13, 'Card'],
    [NESTED.indexOf('<Row'), 'Row'],
    [NESTED.indexOf('<UI'), ''],
    [0, null],
  ])('at %d is %p', (start, name) => {
    expect(jsxNameAt(parseSource(NESTED), start)).toBe(name);
  });
});

describe('removeUsage tidies up', () => {
  const remove = (source: string, name = 'Card'): string => {
    const result = removeNth(source, name);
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

describe('removeUsage keeps the code valid', () => {
  const IMPORT = `import { Card } from './Card';\n`;

  it.each([
    ['used once more in the parent', '<View><Card a /><Text /><Card b /></View>', '<View><Text /><Card b /></View>', IMPORT],
    ['rendered through map', '<View>{ids.map((id) => <Card key={id} />)}</View>', '<View>{ids.map((id) => null)}</View>', ''],
    ['returned from a map callback', '<View>{ids.map((id) => { return <Card key={id} />; })}</View>', '<View>{ids.map((id) => { return null; })}</View>', ''],
    ['returned from a render prop', '<List renderItem={() => <Card />} />', '<List renderItem={() => null} />', ''],
    ['given as a prop', '<Row icon={<Card />} />', '<Row icon={null} />', ''],
    ['shown on a condition', '<View>{show && <Card />}</View>', '<View>{show && null}</View>', ''],
    ['in one branch of a ternary', '<View>{show ? <Card /> : <Text />}</View>', '<View>{show ? null : <Text />}</View>', ''],
    ['in both branches of a ternary', '<View>{show ? <Card a /> : <Card b />}</View>', '<View>{show ? null : <Card b />}</View>', IMPORT],
    ['wrapped around other elements', '<View><Card><Text /></Card><Row /></View>', '<View><Row /></View>', ''],
    ['wrapped around itself', '<View><Card><Card /></Card></View>', '<View></View>', ''],
    ['that is the only child', '<View><Card /></View>', '<View></View>', ''],
    ['that is the only child of a fragment', '<><Card /></>', '<></>', ''],
    ['that is all the parent renders', '<Card />', 'null', ''],
    ['in parentheses', '(\n  <Card />\n)', '(\n  null\n)', ''],
    ['in an array', '[<Card key="a" />, <Row key="b" />]', '[null, <Row key="b" />]', ''],
    ['with a type argument', '<View><Card<Item> /></View>', '<View></View>', ''],
  ])('for a usage %s', (_label, before, after, importLeft) => {
    const page = (jsx: string) => `export const Page = () => ${jsx};\n`;
    expect(removeNth(`${IMPORT}${page(before)}`, 'Card')).toEqual({ ok: true, source: `${importLeft}${page(after)}` });
  });

  it.each([
    ['return', 'function Page() { return<Card />; }', 'function Page() { return null; }'],
    ['export default', 'export default<Card />;', 'export default null;'],
    ['as', 'const card = <Card />as unknown;', 'const card = null as unknown;'],
  ])('for a usage with no space next to %s', (_label, before, after) => {
    expect(removeNth(`${IMPORT}${before}\n`, 'Card')).toEqual({ ok: true, source: `${after}\n` });
  });

  it.each([
    ['in a comment', '<View>{/* <Card /> */}</View>'],
    ['given as a component', '<Stack.Screen component={Card} />'],
    ['of a namespace', '<UI.Card />'],
  ])('and finds no usage %s', (_label, jsx) => {
    expect(startsOf(`${IMPORT}export const Page = () => ${jsx};\n`, 'Card')).toEqual([]);
  });
});
