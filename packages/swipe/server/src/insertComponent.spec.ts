import { describe, expect, it } from 'bun:test';
import { hookSignature } from '../../shared/hookSignature';
import { checkModuleContract, parseProgram } from './extract';
import {
  checkEditedSource,
  componentNameForFile,
  insertComponentIntoParent,
  insertJsxIntoComponent,
  relativeImportPath,
} from './insertComponent';

const CHILD = 'PromoBanner';
const IMPORT_PATH = './PromoBanner';
const IMPORT_LINE = `import { ${CHILD} } from '${IMPORT_PATH}';`;

function insert(parentSource: string, parentName = 'Card') {
  return insertComponentIntoParent({ parentSource, parentName, childName: CHILD, importPath: IMPORT_PATH });
}

function inserted(parentSource: string, parentName = 'Card'): string {
  const result = insert(parentSource, parentName);
  if (!result.ok) throw new Error(`expected insert to succeed: ${result.reason}`);
  return result.source;
}

function reasonOf(parentSource: string, parentName = 'Card'): string {
  const result = insert(parentSource, parentName);
  if (result.ok) throw new Error('expected insert to fail');
  return result.reason;
}

describe('insertComponentIntoParent', () => {
  it('appends <Child /> as the last child of the parent root JSX element', () => {
    const source = `import { Text, View } from 'react-native';\n\nexport function Card() { return <View><Text>hi</Text></View>; }\n`;
    expect(inserted(source)).toBe(
      `import { Text, View } from 'react-native';\n${IMPORT_LINE}\n\nexport function Card() { return <View><Text>hi</Text><PromoBanner /></View>; }\n`,
    );
  });

  it('indents the child like the last child in a multi-line root', () => {
    const source = `import { Text, View } from 'react-native';

export default function Card() {
  return (
    <View style={{ padding: 8 }}>
      <Text>hi</Text>
    </View>
  );
}
`;
    expect(inserted(source)).toBe(`import { Text, View } from 'react-native';
${IMPORT_LINE}

export default function Card() {
  return (
    <View style={{ padding: 8 }}>
      <Text>hi</Text>
      <PromoBanner />
    </View>
  );
}
`);
  });

  it('expands a self-closing root JSX element and supports fragments', () => {
    const selfClosing = `import { View } from 'react-native';\nexport const Card = () => <View style={{ flex: 1 }} />;\n`;
    expect(inserted(selfClosing)).toContain('<View style={{ flex: 1 }}><PromoBanner /></View>');

    const fragment = `import { Text } from 'react-native';\nexport function Card() {\n  return (\n    <>\n      <Text>a</Text>\n    </>\n  );\n}\n`;
    expect(inserted(fragment)).toContain('      <Text>a</Text>\n      <PromoBanner />\n    </>');
  });

  it('adds the import at the top when the parent has no imports', () => {
    const source = `export function Card() {\n  return <section />;\n}\n`;
    expect(inserted(source).startsWith(`${IMPORT_LINE}\n`)).toBe(true);
  });

  it('does not duplicate an existing import of the child', () => {
    const source = `import { View } from 'react-native';\n${IMPORT_LINE}\nexport function Card() { return <View />; }\n`;
    const result = inserted(source);
    expect(result.split(IMPORT_LINE)).toHaveLength(2);
    expect(result).toContain('<View><PromoBanner /></View>');
  });

  it('rejects a child name that is already bound to something else', () => {
    const fromElsewhere = `import { PromoBanner } from './Other';\nexport function Card() { return <PromoBanner />; }\n`;
    expect(reasonOf(fromElsewhere)).toMatch(/PromoBanner is already imported from \.\/Other/);
    const renamed = `import { Banner as PromoBanner } from './PromoBanner';\nexport function Card() { return <PromoBanner />; }\n`;
    expect(reasonOf(renamed)).toMatch(/PromoBanner is already imported/);
    const local = `function PromoBanner() { return null; }\nexport function Card() { return <PromoBanner />; }\n`;
    expect(reasonOf(local)).toMatch(/PromoBanner is already declared/);
  });

  it.each([
    [
      'multiple returns',
      `export function Card({ ready }: { ready: boolean }) {\n  if (!ready) return null;\n  return <div />;\n}\n`,
      /exactly one return/,
    ],
    ['a conditional root JSX', `export function Card({ a }: { a: boolean }) {\n  return a ? <div /> : <span />;\n}\n`, /conditional/],
    ['no JSX root', `export function Card() {\n  return null;\n}\n`, /does not return a JSX element/],
    ['a return nested in a block', `export function Card() {\n  {\n    return <div />;\n  }\n}\n`, /top level/],
    ['a missing component', `export function Other() {\n  return <div />;\n}\n`, /Card/],
    ['a class component', `import { Component } from 'react';\nexport class Card extends Component { render() { return <div />; } }\n`, /class/],
    ['unparseable source', `export function Card( {`, /parse/],
    ['a component that only names itself', `const Alias = Card;\nconst Card = Alias;\nexport default Card;\n`, /not a function component/],
  ])('rejects a parent with %s', (_label, source, expected) => {
    expect(reasonOf(source)).toMatch(expected);
  });

  it('rejects a child name that is not a component name', () => {
    const parentSource = `export function Card() { return <div />; }\n`;
    expect(
      insertComponentIntoParent({ parentSource, parentName: 'Card', childName: 'promo-banner', importPath: IMPORT_PATH }),
    ).toEqual({ ok: false, reason: 'invalid component name: promo-banner' });
  });

  it('ignores returns inside nested functions and finds components behind memo or a default identifier', () => {
    const nested = `import { View, Text } from 'react-native';
export function Card() {
  const label = () => {
    return 'x';
  };
  return <View><Text>{label()}</Text></View>;
}
`;
    expect(inserted(nested)).toContain('</Text><PromoBanner /></View>');

    const memo = `import { memo } from 'react';\nimport { View } from 'react-native';\nfunction CardImpl() { return <View />; }\nexport const Card = memo(CardImpl);\n`;
    expect(inserted(memo)).toContain('function CardImpl() { return <View><PromoBanner /></View>; }');

    const defaultIdentifier = `import { View } from 'react-native';\nfunction Card() { return <View />; }\nexport default Card;\n`;
    expect(inserted(defaultIdentifier)).toContain('function Card() { return <View><PromoBanner /></View>; }');
  });

  it('keeps the parent module contract and hook signature', () => {
    const source = `import { useState } from 'react';
import { Text, View } from 'react-native';

export const CARD_HEIGHT = 120;
export type CardProps = { title: string };

export default function Card({ title }: CardProps) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Text onPress={() => setOpen(!open)}>{title}</Text>
    </View>
  );
}
`;
    const result = inserted(source);
    expect(checkModuleContract(parseProgram(result), parseProgram(source), 'Card')).toBeNull();
    expect(hookSignature(result)).toBe(hookSignature(source));
    expect(result).toContain('export const CARD_HEIGHT = 120;');
  });
});

describe('insertComponentIntoParent placement and props', () => {
  const PROPS = { label: 'Today', count: 3, enabled: true };
  const TAG_WITH_PROPS = '<PromoBanner label="Today" count={3} enabled />';
  const MULTI_LINE = `import { Text, View } from 'react-native';

export function Card() {
  return (
    <View style={{ padding: 8 }}>
      <Text>first</Text>
      <Text>last</Text>
    </View>
  );
}
`;

  function insertWith(parentSource: string, options: { placement?: 'start' | 'end'; props?: Record<string, string | number | boolean> }) {
    const result = insertComponentIntoParent({
      parentSource,
      parentName: 'Card',
      childName: CHILD,
      importPath: IMPORT_PATH,
      ...options,
    });
    if (!result.ok) throw new Error(`expected insert to succeed: ${result.reason}`);
    return result.source;
  }

  it('inserts at the start as the first child, indented like it', () => {
    expect(insertWith(MULTI_LINE, { placement: 'start' })).toContain(
      '    <View style={{ padding: 8 }}>\n      <PromoBanner />\n      <Text>first</Text>\n      <Text>last</Text>\n    </View>',
    );
  });

  it('treats an explicit end placement like the default', () => {
    expect(insertWith(MULTI_LINE, { placement: 'end' })).toBe(inserted(MULTI_LINE));
  });

  it.each([
    ['end', `      <Text>last</Text>\n      ${TAG_WITH_PROPS}\n    </View>`],
    ['start', `<View style={{ padding: 8 }}>\n      ${TAG_WITH_PROPS}\n      <Text>first</Text>`],
  ] as const)('renders literal props on the child at the %s', (placement, expected) => {
    expect(insertWith(MULTI_LINE, { placement, props: PROPS })).toContain(expected);
  });

  it('inserts at the start of a single-line root right after the opening tag', () => {
    const source = `import { Text, View } from 'react-native';\nexport function Card() { return <View><Text>hi</Text></View>; }\n`;
    expect(insertWith(source, { placement: 'start', props: PROPS })).toContain(
      `<View>${TAG_WITH_PROPS}<Text>hi</Text></View>`,
    );
  });

  it.each(['start', 'end'] as const)('expands a self-closing root with props at the %s', (placement) => {
    const source = `import { View } from 'react-native';\nexport const Card = () => <View style={{ flex: 1 }} />;\n`;
    expect(insertWith(source, { placement, props: PROPS })).toContain(
      `<View style={{ flex: 1 }}>${TAG_WITH_PROPS}</View>`,
    );
  });

  it('inserts at the start of a fragment', () => {
    const fragment = `import { Text } from 'react-native';\nexport function Card() {\n  return (\n    <>\n      <Text>a</Text>\n    </>\n  );\n}\n`;
    expect(insertWith(fragment, { placement: 'start' })).toContain('    <>\n      <PromoBanner />\n      <Text>a</Text>\n    </>');
  });

  it('inserts at the start of an empty multi-line root like the end does', () => {
    const source = `import { View } from 'react-native';\nexport function Card() {\n  return (\n    <View>\n    </View>\n  );\n}\n`;
    expect(insertWith(source, { placement: 'start' })).toBe(inserted(source));
  });

  it('writes strings that JSX attributes cannot hold as expressions that still parse', () => {
    const source = `import { View } from 'react-native';\nexport function Card() { return <View />; }\n`;
    const result = insertWith(source, { props: { label: 'say "hi" & {bye}' } });
    expect(result).toContain('<PromoBanner label={"say \\"hi\\" & {bye}"} />');
    expect(() => parseProgram(result)).not.toThrow();
  });
});

describe('insertComponentIntoParent leaf roots', () => {
  it.each([
    ['<Image source={hero} />', 'Image'],
    ['<TextInput value={text} />', 'TextInput'],
    ['<Switch value />', 'Switch'],
    ['<ActivityIndicator />', 'ActivityIndicator'],
    ['<FlatList data={rows} renderItem={renderRow} />', 'FlatList'],
    ['<Animated.Image source={hero} />', 'Animated.Image'],
    ['<Image source={hero}></Image>', 'Image'],
  ])('rejects a root %s, which cannot hold children', (root, tag) => {
    const source = `export function Card() {\n  return ${root};\n}\n`;
    expect(reasonOf(source)).toBe(`Card returns <${tag}>, which cannot hold children; insert needs a container root such as <View>`);
  });

  it.each(['<View style={{ flex: 1 }} />', '<ImageBackground source={hero} />', '<Pressable onPress={go} />'])(
    'still expands a self-closing container root %s',
    (root) => {
      const source = `export function Card() {\n  return ${root};\n}\n`;
      expect(inserted(source)).toContain('<PromoBanner /></');
    },
  );
});

describe('insertJsxIntoComponent', () => {
  it('appends JSX with attributes and text children and imports its binding', () => {
    const source = `import { Text, View } from 'react-native';

export default function Home() {
  return (
    <View>
      <Text>Home</Text>
    </View>
  );
}
`;
    const result = insertJsxIntoComponent({
      source,
      componentName: 'Home',
      jsx: '<Link href="/weekly" style={{ padding: 4 }}>Weekly →</Link>',
      importName: 'Link',
      importSource: 'expo-router',
    });
    expect(result).toEqual({
      ok: true,
      source: `import { Text, View } from 'react-native';
import { Link } from 'expo-router';

export default function Home() {
  return (
    <View>
      <Text>Home</Text>
      <Link href="/weekly" style={{ padding: 4 }}>Weekly →</Link>
    </View>
  );
}
`,
    });
  });

  it('refuses JSX that would leave a file that does not parse', () => {
    const result = insertJsxIntoComponent({
      source: `export function Card() { return <View></View>; }\n`,
      componentName: 'Card',
      jsx: '<Badge',
      importName: 'Badge',
      importSource: './Badge',
    });
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('does not parse') });
  });

  it('refuses to expand a self-closing root when asked not to', () => {
    const source = `export default function Home() {\n  return <View />;\n}\n`;
    expect(
      insertJsxIntoComponent({
        source,
        componentName: 'Home',
        jsx: '<Link href="/weekly">Weekly →</Link>',
        importName: 'Link',
        importSource: 'expo-router',
        expandSelfClosing: false,
      }),
    ).toEqual({ ok: false, reason: 'Home returns a self-closing <View />; there is no child list to add to' });
  });
});

describe('checkEditedSource', () => {
  const source = `export function Card() { const [open] = useState(0); return <View />; }\n`;
  const check = (edited: string) => checkEditedSource({ source, program: parseProgram(source) }, edited, 'Card');

  it.each([
    ['does not parse', `${source}}`, /does not parse/],
    ['loses an export', source.replace('export ', ''), /must stay a named export/],
    ['changes a hook call', source.replace('useState(0)', 'useState(1)'), /hook signature/],
  ])('refuses an edit that %s', (_label, edited, expected) => {
    expect(check(edited)).toMatch(expected);
  });

  it('accepts an edit that only adds JSX', () => {
    expect(check(source.replace('<View />', '<View><Badge /></View>'))).toBeNull();
  });
});

describe('relativeImportPath', () => {
  it.each([
    ['src/components/Card.tsx', 'src/components/PromoBanner.tsx', './PromoBanner'],
    ['src/screens/Home.tsx', 'src/components/PromoBanner.tsx', '../components/PromoBanner'],
    ['App.tsx', 'src/components/PromoBanner.tsx', './src/components/PromoBanner'],
    ['src/a/b/Deep.tsx', 'Top.ts', '../../../Top'],
    ['src/Card.tsx', 'src/data/copy.json', './data/copy.json'],
  ])('from %s to %s is %s', (fromFile, toFile, expected) => {
    expect(relativeImportPath(fromFile, toFile)).toBe(expected);
  });
});

describe('componentNameForFile', () => {
  it.each([
    ['src/components/PromoBanner.tsx', 'PromoBanner'],
    ['Hero2.tsx', 'Hero2'],
  ])('reads %s as %s', (relativeFile, expected) => {
    expect(componentNameForFile(relativeFile)).toBe(expected);
  });

  it.each(['src/components/promoBanner.tsx', 'src/components/Promo-Banner.tsx', 'src/components/2Fast.tsx', 'src/components/.tsx'])(
    'rejects %s',
    (relativeFile) => {
      expect(() => componentNameForFile(relativeFile)).toThrow(/component file name/);
    },
  );
});

describe('insertComponentIntoParent keeps the rest of the file as it is', () => {
  it.each([
    [
      'a comment after the last import',
      `import { View } from 'react-native'; // eslint-disable-line\n\nexport function Card() { return <View />; }\n`,
      `import { View } from 'react-native'; // eslint-disable-line\n${IMPORT_LINE}\n\nexport function Card() { return <View><PromoBanner /></View>; }\n`,
    ],
    [
      "a 'use dom' directive",
      `'use dom';\n\nexport function Card() { return <div />; }\n`,
      `'use dom';\n${IMPORT_LINE}\n\nexport function Card() { return <div><PromoBanner /></div>; }\n`,
    ],
    [
      'a byte order mark',
      `\uFEFFexport function Card() { return <div />; }\n`,
      `\uFEFF${IMPORT_LINE}\nexport function Card() { return <div><PromoBanner /></div>; }\n`,
    ],
    [
      'CRLF line endings',
      `import { View } from 'react-native';\r\nexport function Card() {\r\n  return (\r\n    <View>\r\n      <View />\r\n    </View>\r\n  );\r\n}`,
      `import { View } from 'react-native';\r\n${IMPORT_LINE}\r\nexport function Card() {\r\n  return (\r\n    <View>\r\n      <View />\r\n      <PromoBanner />\r\n    </View>\r\n  );\r\n}`,
    ],
  ])('with %s', (_label, before, after) => {
    expect(inserted(before)).toBe(after);
  });

  it('does not count a type import as the component', () => {
    const source = `import type { PromoBanner } from './PromoBanner';\nexport function Card() { return <div />; }\n`;
    expect(reasonOf(source)).toMatch(/PromoBanner is already imported/);
  });
});

describe('insertComponentIntoParent with several components in the file', () => {
  it('edits the named export and not the default export before it', () => {
    const source = `export default function List() { return <ul />; }\nexport function Card() { return <div />; }\n`;
    expect(inserted(source)).toBe(
      `${IMPORT_LINE}\nexport default function List() { return <ul />; }\nexport function Card() { return <div><PromoBanner /></div>; }\n`,
    );
  });
});
