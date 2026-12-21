import { describe, expect, it } from 'bun:test';
import { validateVersion } from '../../server/src/extract';
import { buildRequireMap, evaluateComponent, evaluateModule } from './evaluate';

const jsxRuntime = {
  jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
  jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }),
  Fragment: 'Fragment',
};

const NAMED_CARD = `export function Card() { return null; }`;

function compile(code: string, originalSource = NAMED_CARD): string {
  const result = validateVersion({
    code,
    name: 'Card',
    allowedImports: ['react', 'react-native', './Badge'],
    expectedSignature: '',
    filename: 'Card.tsx',
    originalSource,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.compiled;
}

describe('evaluateComponent', () => {
  it('turns compiled version code into a renderable component using supplied modules', () => {
    const compiled = compile(`
      import { View, Text } from 'react-native';
      import { Badge } from './Badge';
      export function Card() {
        return <View><Badge label="hi" /><Text>Card</Text></View>;
      }
    `);
    const requireFn = buildRequireMap(
      [{ source: './Badge', module: { Badge: 'BadgeComponent' } }],
      {
        react: {},
        'react/jsx-runtime': jsxRuntime,
        'react-native': { View: 'View', Text: 'Text' },
      },
    );
    const Card = evaluateComponent(compiled, 'Card', requireFn);
    const tree = Card({}) as { type: string; props: { children: unknown[] } };
    expect(tree.type).toBe('View');
    expect(tree.props.children).toEqual([
      { type: 'BadgeComponent', props: { label: 'hi' } },
      { type: 'Text', props: { children: 'Card' } },
    ]);
  });

  it('supports default exports', () => {
    const compiled = compile(
      `
      import { Text } from 'react-native';
      export default function Card() { return <Text>hi</Text>; }
    `,
      `export default function Card() { return null; }`,
    );
    const requireFn = buildRequireMap([], {
      react: {},
      'react/jsx-runtime': jsxRuntime,
      'react-native': { Text: 'Text' },
    });
    const Card = evaluateComponent(compiled, 'Card', requireFn);
    expect((Card({}) as { type: string }).type).toBe('Text');
  });

  it('throws when the component is missing', () => {
    const compiled = `exports.SomethingElse = function SomethingElse() { return null; };`;
    const requireFn = buildRequireMap([], {
      react: {},
      'react/jsx-runtime': jsxRuntime,
      'react-native': { Text: 'Text' },
    });
    expect(() => evaluateComponent(compiled, 'Card', requireFn)).toThrow(/Card/);
  });

  it('throws for an import that is not in the map', () => {
    const requireFn = buildRequireMap([], {
      react: {},
      'react/jsx-runtime': jsxRuntime,
      'react-native': { Text: 'Text' },
    });
    expect(() => requireFn('lodash')).toThrow(/lodash/);
  });

  it('evaluates a compiled non-component module and returns its exports', () => {
    const result = validateVersion({
      code: `export const theme = { colors: { background: '#FFFFFF' } };`,
      name: 'theme',
      allowedImports: [],
      expectedSignature: '',
      filename: 'theme.ts',
      originalSource: `export const theme = { colors: { background: '#FFFFFF' } };`,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const requireFn = buildRequireMap([], { react: {}, 'react/jsx-runtime': jsxRuntime });
    const exports = evaluateModule(result.compiled, requireFn);
    expect(exports.theme).toEqual({ colors: { background: '#FFFFFF' } });
  });

  it('gives every module an __esModule marker and a default export', () => {
    const requireFn = buildRequireMap(
      [{ source: './Badge', module: { Badge: 'BadgeComponent' } }],
      { react: { useState: 'useState' }, 'react/jsx-runtime': jsxRuntime, 'react-native': {} },
    );
    expect(requireFn('./Badge').__esModule).toBe(true);
    expect(requireFn('./Badge').Badge).toBe('BadgeComponent');
    expect(requireFn('react').useState).toBe('useState');
    expect(requireFn('react').default).toBeDefined();
  });
});
