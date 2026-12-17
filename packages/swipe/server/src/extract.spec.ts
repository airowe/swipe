import { describe, expect, it } from 'bun:test';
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
    );
    expect(result.ok).toBe(true);
  });
});
