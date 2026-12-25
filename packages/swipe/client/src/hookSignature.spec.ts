import { describe, expect, it } from 'bun:test';
import { hookSignature } from './hookSignature';

describe('hookSignature', () => {
  it('gives the same signature to identical hook usage', () => {
    const a = `function Card({ title }) { const [n, setN] = useState(0); return title; }`;
    const b = `function Card({ title }) { const [n, setN] = useState(0); return title; }`;
    expect(hookSignature(a)).toBe(hookSignature(b));
  });

  it('treats single and double quoted strings the same', () => {
    expect(hookSignature(`function A() { const [s] = useState(''); }`)).toBe(
      hookSignature(`function B() { const [s] = useState(""); }`),
    );
  });

  it('ignores whitespace and comments', () => {
    const compact = `function A() { const [s] = useState('x', 2); }`;
    const spaced = `function A() {
      // initial state
      const [s] = useState(  'x' , 2 ); /* trailing */
    }`;
    expect(hookSignature(compact)).toBe(hookSignature(spaced));
  });

  it('differs when a hook is added', () => {
    const one = `function A() { const [s] = useState(0); }`;
    const two = `function B() { const [s] = useState(0); const r = useRef(null); }`;
    expect(hookSignature(one)).not.toBe(hookSignature(two));
  });

  it('differs when hook order changes', () => {
    const first = `function A() { useState(0); useEffect(() => {}); }`;
    const second = `function B() { useEffect(() => {}); useState(0); }`;
    expect(hookSignature(first)).not.toBe(hookSignature(second));
  });

  it('records custom hooks and member-expression hooks in order', () => {
    expect(
      hookSignature(`function A() { const t = useTheme(); const [s] = React.useState(1); }`),
    ).toBe('useTheme()|useState(1)');
  });

  it('does not treat plain identifiers as hooks', () => {
    expect(hookSignature(`function A() { user(1); use(2); }`)).toBe('');
  });

  it('keeps nested parentheses inside hook arguments intact', () => {
    expect(
      hookSignature(`function A() { const v = useMemo(() => compute(1, 2), [a]); }`),
    ).toBe('useMemo(() => compute(1, 2), [a])'.replace(/\s+/g, ''));
  });

  it('ignores TypeScript type arguments on hook calls', () => {
    expect(
      hookSignature(`function A() { const [n] = useState<Record<string, number>>({ a: 1 }); }`),
    ).toBe('useState({a:1})');
  });
});

describe('hooks with type arguments', () => {
  it.each([
    ['useRef<(value: string) => void>(null)', 'useRef(null)'],
    ['useState<(() => void) | null>(null)', 'useState(null)'],
    ['useState<Map<string, () => void>>(initial)', 'useState(initial)'],
    ["useState<'a)' | 'b>'>('a)')", 'useState("a)")'],
    ['useRef<{ run: (value: string) => void }>({ run })', 'useRef({run})'],
    ['React.useRef<(value: string) => void>(null)', 'useRef(null)'],
  ])('counts %s', (call, expected) => {
    expect(hookSignature(`const a = ${call}; const [b] = useState(1);`)).toBe(`${expected}|useState(1)`);
  });

  it('does not take a comparison for a call', () => {
    expect(hookSignature('const a = useful < limit; const [b] = useState(1);')).toBe('useState(1)');
  });
});

describe('hooks after text that only looks like code', () => {
  const AFTER = 'const [b] = useState(1);';

  it.each([
    ['an apostrophe in JSX text', `const a = <Text>Don't</Text>;`],
    ['an apostrophe in nested JSX text', `const a = <View><Text>It's</Text> isn't {name}'s</View>;`],
    ['a backtick in JSX text', 'const a = <Text>a ` b</Text>;'],
    ['a URL in JSX text', `const a = <Text>https://example.com</Text>;`],
    ['a comment opener in JSX text', `const a = <Text>src/*.ts</Text>;`],
    ['an apostrophe in a fragment', `const a = <>Don't</>;`],
    ['an apostrophe after a self-closing element', `const a = <View><Icon name="x" /> Don't</View>;`],
    ['an apostrophe after an attribute with an arrow', `const a = <Text onPress={() => go(1)}>Don't</Text>;`],
    ['an apostrophe in JSX returned by a callback', `const a = items.map((item) => <Text key={item}>Don't</Text>);`],
    ['an apostrophe in a member tag with type arguments', `const a = <List.Item<Row> row={row}>Don't</List.Item>;`],
    ['a backslash at the end of a JSX attribute', String.raw`const a = <Text path="C:\">x</Text>;`],
    ['an apostrophe in a double quoted attribute', `const a = <Text title="Don't" />;`],
    ['an apostrophe in a comment', `// don't\n/* can't */`],
    ['an apostrophe in a comment between attributes', `const a = <Text /* don't */ title="x" />;`],
    ['an apostrophe in a comment child', `const a = <Text>{/* don't */}</Text>;`],
    ['a quote in a regex', `const a = name.replace(/'/g, "");`],
    ['a quote in a regex class with a slash', `const a = /[/']/.test(name);`],
    ['a regex after a block', `if (ready) { go(); }\n/'/.test(name);`],
    ['a regex after a condition', `if (ready) /'/.exec(name);`],
    ['two divisions', `const a = width / 2 + (height) / 2;`],
    ['a division after a non-null assertion', `const a = width! / 2; const c = 'x/';`],
    ['a comment opener in a string', `const a = 'http://x';`],
    ['a quote in a template literal', "const a = `Don't ${name ? `it's` : '}'} \\` can't`;"],
    ['a generic arrow function', `const a = <T,>(value: T) => value;`],
    ['a constrained generic arrow function', `const a = <T extends string>(value: T) => value;`],
    ['a comparison', `const a = count < limit && limit > 1;`],
  ])('finds the hook after %s', (_label, code) => {
    expect(hookSignature(`${code}\n${AFTER}`)).toBe('useState(1)');
  });

  it('does not take JSX text for a call', () => {
    expect(hookSignature('const a = <Text>useState(0)</Text>;')).toBe('');
  });

  it.each([
    ['a JSX child', '<Text>{useName()}</Text>'],
    ['a JSX attribute', '<Text style={useName()}>x</Text>'],
    ['a template literal', '`Hi ${useName()}`'],
  ])('counts a hook called in %s', (_label, code) => {
    expect(hookSignature(`const a = ${code};`)).toBe('useName()');
  });

  it('reads hook arguments past an apostrophe and a bracket in JSX text', () => {
    expect(hookSignature(`const a = useMemo(() => <Text>Don't :)</Text>, [b]); ${AFTER}`)).toBe(
      `useMemo(()=><Text>Don't:)</Text>,[b])|useState(1)`,
    );
  });

  it('tells apart hook calls that differ after JSX text with an apostrophe', () => {
    const version = (hook: string) => `function A() { const x = <Text>Don't</Text>; ${hook} return x; }`;
    expect(hookSignature(version('useState(0);'))).not.toBe(hookSignature(version('')));
  });
});

describe('hookSignature on long sources', () => {
  it('reads many comparisons against a use* name in linear time', () => {
    const comparisons = 'useA<1;\n'.repeat(50_000);
    const started = performance.now();
    expect(hookSignature(`${comparisons}useState<Map<string, number>>(0);`)).toBe('useState(0)');
    expect(performance.now() - started).toBeLessThan(4_000);
  });
});
