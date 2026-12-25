import { describe, expect, it } from 'bun:test';
import { parseCandidateFiles } from './candidateFiles';
import { extractCode, validateVersion } from './extract';

const ALLOWED = ['react', 'react-native', './Badge', './QuantityStepper', '../data/products'];
const FILENAME = '/project/src/components/Card.tsx';

function validate(code: string, overrides: Partial<Parameters<typeof validateVersion>[0]> = {}) {
  return validateVersion({
    code,
    name: 'Card',
    allowedImports: ALLOWED,
    expectedSignature: '',
    filename: FILENAME,
    originalSource: `import { View } from 'react-native';\nexport function Card() { return <View />; }`,
    ...overrides,
  });
}

describe('extractCode', () => {
  it('strips a tsx code fence from the reply', () => {
    const reply = "Here is the redesign:\n```tsx\nimport { View } from 'react-native';\nexport function Card() { return <View />; }\n```\n";
    expect(extractCode(reply)).toBe(
      "import { View } from 'react-native';\nexport function Card() { return <View />; }",
    );
  });

  it('returns trimmed text when there are no fences', () => {
    const reply = "  import { View } from 'react-native';\nexport function Card() { return <View />; }\n";
    expect(extractCode(reply)).toBe(
      "import { View } from 'react-native';\nexport function Card() { return <View />; }",
    );
  });

  it('prefers the fence that contains the component when the reply has several', () => {
    const reply = [
      'Before:',
      '```tsx',
      'const note = "old";',
      '```',
      'After:',
      '```tsx',
      "import { Text } from 'react-native';",
      'export function Card() { return <Text>new</Text>; }',
      '```',
    ].join('\n');
    expect(extractCode(reply)).toBe(
      "import { Text } from 'react-native';\nexport function Card() { return <Text>new</Text>; }",
    );
  });

  it('strips an unterminated fence', () => {
    const reply = "```tsx\nimport { View } from 'react-native';\nexport function Card() { return <View />; }";
    expect(extractCode(reply)).toBe(
      "import { View } from 'react-native';\nexport function Card() { return <View />; }",
    );
  });

  const CARD_SOURCE = "import { View } from 'react-native';\nexport function Card() { return <View />; }";

  it.each([
    ['a title attribute', '```tsx title="Card.tsx"'],
    ['a colon path', '```tsx:Card.tsx'],
    ['a language only', '```tsx'],
    ['no info string', '```'],
  ])('reads a fence opened with %s', (_label, opening) => {
    const reply = `${opening}\n${CARD_SOURCE}\n\`\`\`\n`;
    expect(extractCode(reply)).toBe(CARD_SOURCE);
  });

  it.each([
    ['a title attribute', '```tsx title="Card.tsx"'],
    ['a colon path', '```tsx:Card.tsx'],
  ])('keeps prose out of the code when the fence has %s', (_label, opening) => {
    const reply = `Here is the redesign:\n\n${opening}\n${CARD_SOURCE}\n\`\`\`\n\nThe card now uses a View.`;
    expect(extractCode(reply)).toBe(CARD_SOURCE);
  });

  it('pairs fences correctly when an earlier block has an info string', () => {
    const reply = [
      '```ts title="notes.ts"',
      'const note = "old";',
      '```',
      'Then:',
      '```tsx:Card.tsx',
      CARD_SOURCE,
      '```',
    ].join('\n');
    expect(extractCode(reply)).toBe(CARD_SOURCE);
  });

  it.each([
    ['the block with an export over a longer one', `// ${'a longer note '.repeat(20)}`, CARD_SOURCE],
    ['the longest block when none has an export', '<View />', 'function Card() { return <View />; }'],
  ])('picks %s', (_label, other, expected) => {
    for (const blocks of [[other, expected], [expected, other]]) {
      expect(extractCode(blocks.map((block) => `\`\`\`tsx\n${block}\n\`\`\``).join('\n'))).toBe(expected);
    }
  });

  it('merges a duplicated import in the extracted code', () => {
    const reply = [
      '```tsx',
      "import { View } from 'react-native';",
      "import { Text, View } from 'react-native';",
      'export function Card() { return <View><Text>hi</Text></View>; }',
      '```',
    ].join('\n');
    expect(extractCode(reply)).toBe(
      "import { View, Text } from 'react-native';\nexport function Card() { return <View><Text>hi</Text></View>; }",
    );
  });
});

describe('tilde fences', () => {
  const CARD = "import { View } from 'react-native';\nexport function Card() { return <View />; }";
  const BADGE = 'export function Badge() { return null; }';

  it.each([
    ['a language', '~~~tsx', '~~~'],
    ['no info string', '~~~', '~~~'],
    ['a title attribute', '~~~tsx title="Card.tsx"', '~~~'],
    ['a colon path', '~~~tsx:Card.tsx', '~~~'],
    ['more than three tildes', '~~~~tsx', '~~~~'],
    ['an indent', '  ~~~tsx', '  ~~~'],
  ])('reads a fence opened with %s', (_label, opening, closing) => {
    expect(extractCode(`Here is the redesign:\n\n${opening}\n${CARD}\n${closing}\n\nThe card now uses a View.`)).toBe(CARD);
  });

  it('reads a fence with Windows line endings', () => {
    expect(extractCode(`~~~tsx\r\n${BADGE}\r\n~~~\r\n`)).toBe(BADGE);
  });

  it('strips an unterminated fence', () => {
    expect(extractCode(`~~~tsx\n${CARD}`)).toBe(CARD);
  });

  it('prefers the fence that contains the component across both kinds', () => {
    const reply = ['~~~ts', 'const note = "old";', '~~~', 'Then:', '```tsx', CARD, '```'].join('\n');
    expect(extractCode(reply)).toBe(CARD);
  });

  it('keeps backticks inside a tilde fence', () => {
    const code = `// Usage:\n// \`\`\`tsx\n// <Card />\n// \`\`\`\n${CARD}`;
    expect(extractCode(`~~~tsx\n${code}\n~~~`)).toBe(code);
  });

  it('keeps tildes that do not start a line inside a tilde fence', () => {
    const code = "export const RULE = '~~~';\nexport const index = ~~~1;";
    expect(extractCode(`~~~ts\n${code}\n~~~`)).toBe(code);
  });

  it('keeps a tilde fence inside a backtick fence', () => {
    const code = `/*\n~~~tsx\n<Card />\n~~~\n*/\n${CARD}`;
    expect(extractCode(`\`\`\`tsx\n${code}\n\`\`\``)).toBe(code);
  });

  it.each([
    ['inside the fences', ['~~~tsx', '// file: src/Card.tsx', CARD, '~~~', '~~~tsx', '// file: src/Badge.tsx', BADGE, '~~~']],
    ['before the fences', ['// file: src/Card.tsx', '~~~tsx', CARD, '~~~', '// file: src/Badge.tsx', '~~~tsx', BADGE, '~~~']],
    ['in a reply with both kinds of fence', ['~~~tsx', '// file: src/Card.tsx', CARD, '~~~', '```tsx', '// file: src/Badge.tsx', BADGE, '```']],
  ])('reads file markers %s', (_label, lines) => {
    expect(parseCandidateFiles(lines.join('\n'), 'src/Default.tsx')).toEqual([
      { relativeFile: 'src/Card.tsx', source: CARD },
      { relativeFile: 'src/Badge.tsx', source: BADGE },
    ]);
  });
});

describe('validateVersion', () => {
  it('compiles a valid component to CommonJS', () => {
    const result = validate(
      `import { View, Text } from 'react-native';
       export function Card() { return <View><Text>hi</Text></View>; }`,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.compiled).toContain('require("react-native")');
    expect(result.compiled).toContain('exports.Card');
    expect(result.compiled).toContain('react/jsx-runtime');
  });

  it('rejects code that does not compile', () => {
    const result = validate(`export function Card() { return <View>; }`);
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/compile/i) });
  });

  it('rejects imports the original file does not have', () => {
    const result = validate(
      `import { View } from 'react-native';
       import { gradient } from 'expo-linear-gradient';
       export function Card() { return <View />; }`,
    );
    expect(result).toEqual({
      ok: false,
      reason: expect.stringContaining('expo-linear-gradient'),
    });
  });

  it('ignores type-only imports when checking allowed modules', () => {
    const result = validate(
      `import { View } from 'react-native';
       import type { Something } from 'somewhere';
       export function Card() { return <View />; }`,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a version whose hook signature differs from the original', () => {
    const result = validate(
      `import { useState } from 'react';
       import { View } from 'react-native';
       export function Card() { const [open] = useState(false); return <View />; }`,
      { expectedSignature: '' },
    );
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/hook/i) });
  });

  it('accepts a version whose hook signature matches', () => {
    const result = validate(
      `import { useState } from 'react';
       import { View } from 'react-native';
       export function Card() { const [open] = useState(false); return <View />; }`,
      { expectedSignature: 'useState(false)' },
    );
    expect(result.ok).toBe(true);
  });

  it('compares only the hooks of the component, not those of a helper in the file', () => {
    const result = validate(
      `import { useState } from 'react';
       import { View } from 'react-native';
       function Dot() { const [on] = useState(false); return <View />; }
       export function Card() { return <Dot />; }`,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a version that does not export the component when the original does not parse', () => {
    const result = validate(`export function SomethingElse() { return null; }`, { originalSource: 'export function (' });
    expect(result).toEqual({ ok: false, reason: 'export: component Card is not exported' });
  });

  it('rejects a version that does not export the component', () => {
    const result = validate(
      `import { View } from 'react-native';
       export function SomethingElse() { return <View />; }`,
    );
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/export/i) });
  });

  it('keeps the raw TSX source alongside the compiled output', () => {
    const code = `import { View, Text } from 'react-native';
       export function Card() { return <View><Text>hi</Text></View>; }`;
    const result = validate(code);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe(code);
  });

  it('accepts a default export for the component', () => {
    const result = validate(
      `import { View } from 'react-native';
       export default function Card() { return <View />; }`,
      { originalSource: `export default function Card() { return <View />; }` },
    );
    expect(result.ok).toBe(true);
  });
});

const DEFAULT_APP = `import { View, Text } from 'react-native';

export default function App() {
  return <View><Text>hello</Text></View>;
}
`;

const NAMED_CARD = `import { View, Text } from 'react-native';

export function Card() {
  return <View><Text>hello</Text></View>;
}
`;

const CARD_WITH_EXPORTS = `import { View, Text } from 'react-native';

export type CardProps = { title: string };
export const CARD_TAG = 'card';
export function PriceTag({ value }: { value: string }) {
  return <Text>{value}</Text>;
}

export function Card({ title }: CardProps) {
  return <View><Text>{title}</Text></View>;
}
`;

function validateAgainst(originalSource: string, code: string, overrides: Partial<Parameters<typeof validateVersion>[0]> = {}) {
  return validate(code, { originalSource, ...overrides });
}

describe('validateVersion module references', () => {
  const HEADER = `import { Image, View } from 'react-native';\n`;
  const CARD = `export function Card() { return <View />; }`;
  const ORIGINAL = `${HEADER}${CARD}`;

  it.each([
    ['require()', `${HEADER}const chunk = require('lodash');\n${CARD}`],
    ['optional require()', `${HEADER}const chunk = require?.('lodash');\n${CARD}`],
    ['require() inside the component', `${HEADER}export function Card() { require('lodash'); return <View />; }`],
    ['import = require()', `${HEADER}import chunk = require('lodash');\n${CARD}`],
    ['a named re-export', `${HEADER}export { chunk } from 'lodash';\n${CARD}`],
    ['export *', `${HEADER}export * from 'lodash';\n${CARD}`],
    ['export * as', `${HEADER}export * as lodash from 'lodash';\n${CARD}`],
    ['import()', `${HEADER}const load = () => import('lodash');\n${CARD}`],
  ])('rejects %s of a module the original file does not load', (_form, code) => {
    expect(validateAgainst(ORIGINAL, code)).toEqual({ ok: false, reason: 'import not allowed: lodash' });
  });

  it('rejects a new asset require', () => {
    const code = `${HEADER}export function Card() { return <Image source={require('./made-up.png')} />; }`;
    expect(validateAgainst(ORIGINAL, code)).toEqual({ ok: false, reason: 'import not allowed: ./made-up.png' });
  });

  it.each([
    "require!('lodash')",
    "(require as any)('lodash')",
    "(require satisfies any)('lodash')",
    "(0, require)('lodash')",
    "require.call(null, 'lodash')",
    "new (require as any)('lodash')",
    '(require as any)`lodash`',
    "require.resolveWeak('lodash')",
    "((load) => load('lodash'))(require)",
    "({ require }).require('lodash')",
  ])('rejects %s, which loads a module without a plain require()', (expression) => {
    const code = `${HEADER}const chunk = ${expression};\n${CARD}`;
    expect(validateAgainst(ORIGINAL, code)).toEqual({
      ok: false,
      reason: 'import not allowed: non-literal require or import()',
    });
  });

  it('allows the word require where it is not the module loader', () => {
    const code = `${HEADER}const rules = { require: true };\nconst strict = rules.require;\ntype Load = typeof require;\n${CARD}`;
    expect(validateAgainst(ORIGINAL, code)).toMatchObject({ ok: true });
  });

  it('rejects a require whose module cannot be read from the code', () => {
    const code = `${HEADER}const name = 'lodash';\nconst chunk = require(name);\n${CARD}`;
    expect(validateAgainst(ORIGINAL, code)).toEqual({
      ok: false,
      reason: 'import not allowed: non-literal require or import()',
    });
  });

  it.each([
    ['a relative asset require', `${HEADER}export function Card() { return <Image source={require('./photo.png')} />; }`],
    ['a parent folder asset require', `${HEADER}const PHOTO = require('../assets/photo@2x.jpg');\n${CARD}`],
    ['a package require', `${HEADER}const chunk = require('lodash');\n${CARD}`],
    ['a dynamic import', `${HEADER}const load = () => import('./Sheet');\n${CARD}`],
    ['a named re-export', `${HEADER}export { chunk } from 'lodash';\n${CARD}`],
    ['export *', `${HEADER}export * from './theme';\n${CARD}`],
    ['a side-effect import', `import './global.css';\n${HEADER}${CARD}`],
    ['a non-literal require', `${HEADER}const load = (name: string) => require(name);\n${CARD}`],
  ])('keeps %s the original file already has', (_form, source) => {
    expect(validateAgainst(source, source, { allowedImports: ['react-native'] })).toMatchObject({ ok: true });
  });

  it('accepts a require of a module the request allows, such as an attached photo', () => {
    const photo = '../../assets/swipe-image-1234abcd.jpg';
    const code = `${HEADER}export function Card() { return <Image source={require('${photo}')} />; }`;
    expect(validateAgainst(ORIGINAL, code, { allowedImports: ['react-native', photo] })).toMatchObject({ ok: true });
  });

  it('accepts the design-token module', () => {
    const tokens = '../theme/tokens';
    const code = `import { theme } from '${tokens}';\n${HEADER}export function Card() { return <View style={{ padding: theme.space }} />; }`;
    expect(validateAgainst(ORIGINAL, code, { allowedImports: ['react-native', tokens] })).toMatchObject({ ok: true });
  });

  it('ignores references that only load types', () => {
    const code = `${HEADER}export type { Chunk } from 'lodash';\nexport type * from 'lodash';\ntype Lodash = typeof import('lodash');\n${CARD}`;
    expect(validateAgainst(ORIGINAL, code)).toMatchObject({ ok: true });
  });
});

describe('validateVersion module contract', () => {
  it('rejects a default-exported component that becomes a named export', () => {
    const result = validateAgainst(
      DEFAULT_APP,
      `import { View, Text } from 'react-native';
       export function App() { return <View><Text>hello</Text></View>; }`,
      { name: 'App', allowedImports: ['react-native'] },
    );
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('must keep a default export') });
  });

  it('accepts a version that keeps the default export', () => {
    const result = validateAgainst(
      DEFAULT_APP,
      `import { View, Text } from 'react-native';
       export default function App() { return <View><Text>hi</Text></View>; }`,
      { name: 'App', allowedImports: ['react-native'] },
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a named-exported component that becomes a default export', () => {
    const result = validateAgainst(
      NAMED_CARD,
      `import { View, Text } from 'react-native';
       export default function Card() { return <View><Text>hi</Text></View>; }`,
    );
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/named export/i) });
  });

  it('rejects a named-exported component whose name becomes a type', () => {
    const result = validateAgainst(
      NAMED_CARD,
      `export type Card = { title: string };
       export default function App() { return null; }`,
    );
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('Card must stay a named export') });
  });

  it('rejects a named-exported component that is renamed', () => {
    const result = validateAgainst(
      NAMED_CARD,
      `import { View, Text } from 'react-native';
       export default function Other() { return <View><Text>hi</Text></View>; }`,
    );
    expect(result.ok).toBe(false);
  });

  it('accepts a version that keeps the named export', () => {
    const result = validateAgainst(
      NAMED_CARD,
      `import { View, Text } from 'react-native';
       export function Card() { return <View><Text>hi</Text></View>; }`,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a default export that is not a component', () => {
    const result = validateAgainst(DEFAULT_APP, 'export default 42;', {
      name: 'App',
      allowedImports: ['react-native'],
    });
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/default export/i) });
  });

  it('rejects dropping another exported type, constant or helper component', () => {
    const droppedType = validateAgainst(
      CARD_WITH_EXPORTS,
      `import { View, Text } from 'react-native';
       export const CARD_TAG = 'card';
       export function PriceTag({ value }: { value: string }) { return <Text>{value}</Text>; }
       export function Card({ title }: { title: string }) { return <View><Text>{title}</Text></View>; }`,
    );
    expect(droppedType).toEqual({ ok: false, reason: expect.stringMatching(/CardProps/) });

    const droppedConst = validateAgainst(
      CARD_WITH_EXPORTS,
      `import { View, Text } from 'react-native';
       export type CardProps = { title: string };
       export function PriceTag({ value }: { value: string }) { return <Text>{value}</Text>; }
       export function Card({ title }: CardProps) { return <View><Text>{title}</Text></View>; }`,
    );
    expect(droppedConst).toEqual({ ok: false, reason: expect.stringMatching(/CARD_TAG/) });

    const droppedHelper = validateAgainst(
      CARD_WITH_EXPORTS,
      `import { View, Text } from 'react-native';
       export type CardProps = { title: string };
       export const CARD_TAG = 'card';
       export function Card({ title }: CardProps) { return <View><Text>{title}</Text></View>; }`,
    );
    expect(droppedHelper).toEqual({ ok: false, reason: expect.stringMatching(/PriceTag/) });
  });

  it('accepts a version that keeps the other exports and adds a helper inside the file', () => {
    const result = validateAgainst(
      CARD_WITH_EXPORTS,
      `import { View, Text } from 'react-native';

       export type CardProps = { title: string };
       export const CARD_TAG = 'card';
       export function PriceTag({ value }: { value: string }) { return <Text>{value}</Text>; }
       function Helper() { return <Text>helper</Text>; }

       export function Card({ title }: CardProps) { return <View><Helper /><Text>{title}</Text></View>; }`,
    );
    expect(result.ok).toBe(true);
  });

  it('accepts a version that adds an import from an allowed module', () => {
    const result = validateAgainst(
      NAMED_CARD,
      `import { View, Text, StyleSheet } from 'react-native';
       export function Card() { return <View style={styles.box}><Text>hi</Text></View>; }
       const styles = StyleSheet.create({ box: { padding: 8 } });`,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a version that renames another export', () => {
    const result = validateAgainst(
      CARD_WITH_EXPORTS,
      `import { View, Text } from 'react-native';
       export type CardProps = { title: string };
       export const CARD_LABEL = 'card';
       export function PriceTag({ value }: { value: string }) { return <Text>{value}</Text>; }
       export function Card({ title }: CardProps) { return <View><Text>{title}</Text></View>; }`,
    );
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/CARD_TAG/) });
  });

  it('rejects a type export that becomes a value export', () => {
    const result = validateAgainst(
      `export type CardProps = { title: string };
       export function Card() { return null; }`,
      `export const CardProps = { title: '' };
       export function Card() { return null; }`,
    );
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/CardProps/) });
  });

  it('rejects a version whose whole file does not parse even when the component is valid', () => {
    const result = validateAgainst(
      NAMED_CARD,
      `import { View, Text } from 'react-native';
       export function Card() { return <View><Text>hi</Text></View>; }
       const styles = StyleSheet.create({`,
    );
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/compile/i) });
  });
});

type ExportFormRow = {
  form: string;
  original: string;
  keeps: string;
  breaks: string;
};

const EXPORT_FORM_ROWS: ExportFormRow[] = [
  {
    form: 'default function declaration',
    original: `import { View } from 'react-native';
export default function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export default function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'default class declaration',
    original: `import { View } from 'react-native';
export default class Card { render() { return <View />; } }`,
    keeps: `import { View, Text } from 'react-native';
export default class Card { render() { return <View><Text>hi</Text></View>; } }`,
    breaks: `import { View } from 'react-native';
class Card { render() { return <View />; } }
export { Card };`,
  },
  {
    form: 'default identifier for a local component',
    original: `import { View } from 'react-native';
const Card = () => <View />;
export default Card;`,
    keeps: `import { View, Text } from 'react-native';
const Card = () => <View><Text>hi</Text></View>;
export default Card;`,
    breaks: `import { View } from 'react-native';
const Card = () => <View />;
export { Card };`,
  },
  {
    form: 'default identifier for a local non-component',
    original: `import { View } from 'react-native';
const Card = () => <View />;
export default Card;`,
    keeps: `import { View } from 'react-native';
const Card = () => <View />;
export default Card;`,
    breaks: `const Card = 42;
export default Card;`,
  },
  {
    form: 'default arrow expression',
    original: `import { View } from 'react-native';
export default () => <View />;`,
    keeps: `import { View, Text } from 'react-native';
export default () => <View><Text>hi</Text></View>;`,
    breaks: `import { View } from 'react-native';
const Card = () => <View />;
export { Card };`,
  },
  {
    form: 'default export wrapped in memo',
    original: `import { memo } from 'react';
import { View } from 'react-native';
export default memo(function Card() { return <View />; });`,
    keeps: `import { memo } from 'react';
import { View, Text } from 'react-native';
export default memo(function Card() { return <View><Text>hi</Text></View>; });`,
    breaks: `import { memo } from 'react';
import { View } from 'react-native';
export const Card = memo(function Card() { return <View />; });`,
  },
  {
    form: 'default export wrapped in forwardRef',
    original: `import { forwardRef } from 'react';
import { View } from 'react-native';
export default forwardRef(function Card(props, ref) { return <View ref={ref} />; });`,
    keeps: `import { forwardRef } from 'react';
import { View, Text } from 'react-native';
export default forwardRef(function Card(props, ref) { return <View ref={ref}><Text>hi</Text></View>; });`,
    breaks: `import { forwardRef } from 'react';
import { View } from 'react-native';
export const Card = forwardRef(function Card(props, ref) { return <View ref={ref} />; });`,
  },
  {
    form: 'export { Card as default }',
    original: `import { View } from 'react-native';
function Card() { return <View />; }
export { Card as default };`,
    keeps: `import { View, Text } from 'react-native';
function Card() { return <View><Text>hi</Text></View>; }
export { Card as default };`,
    breaks: `import { View } from 'react-native';
function Card() { return <View />; }
export { Card };`,
  },
  {
    form: 'export { Card as default } where Card is not a component',
    original: `import { View } from 'react-native';
function Card() { return <View />; }
export { Card as default };`,
    keeps: `import { View, Text } from 'react-native';
function Card() { return <View><Text>hi</Text></View>; }
export { Card as default };`,
    breaks: `const Card = 42;
export { Card as default };`,
  },
  {
    form: 'named re-export from another module',
    original: `import { View } from 'react-native';
export { Badge } from './Badge';
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export { Badge } from './Badge';
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'export * from another module',
    original: `import { View } from 'react-native';
export * from './Badge';
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export * from './Badge';
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'named const component',
    original: `import { View } from 'react-native';
export const Card = () => <View />;`,
    keeps: `import { View, Text } from 'react-native';
export const Card = () => <View><Text>hi</Text></View>;`,
    breaks: `import { View } from 'react-native';
export const Other = () => <View />;`,
  },
  {
    form: 'named function component',
    original: `import { View } from 'react-native';
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export default function Card() { return <View />; }`,
  },
  {
    form: 'named class component',
    original: `import { View } from 'react-native';
export class Card { render() { return <View />; } }`,
    keeps: `import { View, Text } from 'react-native';
export class Card { render() { return <View><Text>hi</Text></View>; } }`,
    breaks: `import { View } from 'react-native';
export default class Card { render() { return <View />; } }`,
  },
  {
    form: 'other named const export',
    original: `import { View } from 'react-native';
export const CARD_TAG = 'card';
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export const CARD_TAG = 'card';
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'other named function export',
    original: `import { View } from 'react-native';
export function helper() { return 1; }
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export function helper() { return 1; }
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'other named class export',
    original: `import { View } from 'react-native';
export class CardStyle {}
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export class CardStyle {}
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'type-only exports',
    original: `import { View } from 'react-native';
export type CardProps = { title: string };
export interface CardState { open: boolean }
export function Card(props: CardProps) { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export type CardProps = { title: string };
export interface CardState { open: boolean }
export function Card(props: CardProps) { return <View><Text>{props.title}</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export type CardProps = { title: string };
export function Card(props: CardProps) { return <View />; }`,
  },
  {
    form: 'export namespace',
    original: `import { View } from 'react-native';
export namespace CardMeta { export const version = 1; }
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export namespace CardMeta { export const version = 1; }
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'export declare function',
    original: `import { View } from 'react-native';
export declare function formatTitle(value: string): string;
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export declare function formatTitle(value: string): string;
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
  {
    form: 'export declare const',
    original: `import { View } from 'react-native';
export declare const VERSION: number;
export function Card() { return <View />; }`,
    keeps: `import { View, Text } from 'react-native';
export declare const VERSION: number;
export function Card() { return <View><Text>hi</Text></View>; }`,
    breaks: `import { View } from 'react-native';
export function Card() { return <View />; }`,
  },
];

describe('validateVersion export-form table', () => {
  for (const row of EXPORT_FORM_ROWS) {
    it(`accepts a version that keeps ${row.form}`, () => {
      const result = validateAgainst(row.original, row.keeps);
      expect(result.ok).toBe(true);
    });

    it(`rejects a version that breaks ${row.form}`, () => {
      const result = validateAgainst(row.original, row.breaks);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toMatch(/export|compile/i);
    });
  }

  it('accepts an imported default identifier because it cannot tell whether it is a component', () => {
    const result = validateAgainst(
      DEFAULT_APP,
      `import { View } from 'react-native';
       import { Card } from './Badge';
       export default Card;`,
      { name: 'Card', allowedImports: ['react-native', './Badge'] },
    );
    expect(result.ok).toBe(true);
  });

  it('accepts a re-exported default identifier because it cannot tell whether it is a component', () => {
    const result = validateAgainst(
      DEFAULT_APP,
      `export { default } from './Badge';`,
      { name: 'App', allowedImports: ['react-native', './Badge'] },
    );
    expect(result.ok).toBe(true);
  });

  const HEADER = `import { Platform, View } from 'react-native';
import styled from 'styled-components/native';
const A = () => <View />;
const B = () => <View />;
`;
  const EXPRESSION_OVERRIDES = {
    name: 'Card',
    allowedImports: ['react-native', 'styled-components/native'],
  };

  for (const { form, expression } of [
    { form: 'a tagged template', expression: 'styled.View`padding: 4px;`' },
    { form: 'a ternary between components', expression: "Platform.OS === 'ios' ? A : B" },
    { form: 'a ternary with one component branch', expression: "Platform.OS === 'ios' ? A : null" },
    { form: 'a nullish fallback to a component', expression: 'Platform.select({ ios: A }) ?? B' },
    { form: 'a logical fallback to a component', expression: 'null || B' },
  ]) {
    for (const [style, tail] of [
      ['through an identifier', `const Card = ${expression};\nexport default Card;`],
      ['inline', `export default ${expression};`],
    ] as const) {
      it(`accepts a default export that is ${form} ${style}`, () => {
        const source = `${HEADER}${tail}`;
        expect(validateAgainst(source, source, EXPRESSION_OVERRIDES)).toMatchObject({ ok: true });
      });
    }
  }

  for (const { form, expression } of [
    { form: 'a ternary between non-components', expression: "Platform.OS === 'ios' ? 1 : 2" },
    { form: 'a ternary repeating one non-component', expression: "Platform.OS === 'ios' ? size : size" },
    { form: 'a logical expression of non-components', expression: "null ?? 'card'" },
  ]) {
    it(`rejects a default export that is ${form}`, () => {
      const result = validateAgainst(
        `${HEADER}export default A;`,
        `${HEADER}const size = 4;\nconst Card = ${expression};\nexport default Card;`,
        EXPRESSION_OVERRIDES,
      );
      expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('must stay a component') });
    });
  }
});
