import { transformSync, type PluginItem } from '@babel/core';
import transformCommonJs from '@babel/plugin-transform-modules-commonjs';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import { parse } from '@babel/parser';
import traverse, { type NodePath } from '@babel/traverse';
import type { CallExpression, ObjectExpression, ObjectProperty, StringLiteral } from '@babel/types';
import { describe, expect, it } from 'bun:test';
import swipeBabelPlugin from './index';

const ROOT = '/project';
const CARD_FILE = '/project/src/components/Card.tsx';

type WrappedMeta = {
  name: string;
  file: string;
  relativeFile: string;
  id: string;
  signature: string;
  importSources: string[];
};

function run(
  code: string,
  filename = CARD_FILE,
  options: { root?: string; runtime?: string } = {},
): string {
  const result = transformSync(code, {
    filename,
    babelrc: false,
    configFile: false,
    presets: [
      [presetTypescript, { isTSX: true, allExtensions: true }],
      [presetReact, { runtime: 'automatic' }],
    ],
    plugins: [[swipeBabelPlugin, { root: ROOT, ...options }]],
  });
  if (!result?.code) throw new Error('transform produced no code');
  return result.code;
}

function readMeta(object: ObjectExpression): WrappedMeta {
  const fields: Record<string, string> = {};
  let importSources: string[] = [];
  for (const prop of object.properties) {
    if (prop.type !== 'ObjectProperty') continue;
    const key = (prop.key as { name?: string }).name;
    if (!key) continue;
    if (key === 'imports' && prop.value.type === 'ArrayExpression') {
      importSources = prop.value.elements.map((el) => {
        if (!el || el.type !== 'ObjectExpression') return '';
        const sourceProp = el.properties.find(
          (p): p is ObjectProperty =>
            p.type === 'ObjectProperty' && (p.key as { name?: string }).name === 'source',
        );
        return (sourceProp?.value as StringLiteral | undefined)?.value ?? '';
      });
    } else if (prop.value.type === 'StringLiteral') {
      fields[key] = prop.value.value;
    }
  }
  return {
    name: fields.name ?? '',
    file: fields.file ?? '',
    relativeFile: fields.relativeFile ?? '',
    id: fields.id ?? '',
    signature: fields.signature ?? '',
    importSources,
  };
}

function collectWraps(code: string): WrappedMeta[] {
  const ast = parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] });
  const metas: WrappedMeta[] = [];
  traverse(ast, {
    CallExpression(path: NodePath<CallExpression>) {
      const callee = path.node.callee;
      if (callee.type !== 'Identifier' || !callee.name.startsWith('__swipeWrap')) return;
      const meta = path.node.arguments[1];
      if (meta?.type === 'ObjectExpression') metas.push(readMeta(meta));
    },
  });
  return metas;
}

function wrapCount(code: string): number {
  return collectWraps(code).length;
}

describe('swipe babel plugin', () => {
  it('wraps an exported function component with file, name and imported modules', () => {
    const code = run(`
      import { View, Text } from 'react-native';
      import { Badge } from './Badge';

      export function Card() {
        return <View><Badge label="hi" /><Text>Card</Text></View>;
      }
    `);

    expect(wrapCount(code)).toBe(1);
    expect(collectWraps(code)[0]).toEqual({
      name: 'Card',
      file: CARD_FILE,
      relativeFile: 'src/components/Card.tsx',
      id: 'src/components/Card.tsx#Card',
      signature: '',
      importSources: ['react-native', './Badge'],
    });
  });

  it('records the hook signature with normalised arguments', () => {
    const code = run(`
      import { useState } from 'react';
      export function Card({ start }: { start: string }) {
        const [note, setNote] = useState('');
        const [open, setOpen] = useState<boolean>(false);
        return null;
      }
    `);

    expect(collectWraps(code)[0].signature).toBe('useState("")|useState(false)');
  });

  it('wraps exported arrow components and leaves non-component exports alone', () => {
    const code = run(`
      import { Text, View } from 'react-native';

      export const TAX_RATE = 0.2;
      export const useTotal = () => 0;
      export const Footer = () => <Text>Footer</Text>;
      export const Card = () => <View />;
      export type Props = { label: string };
    `);

    expect(collectWraps(code).map((m) => m.name)).toEqual(['Footer', 'Card']);
  });

  it('wraps default exported components, named or anonymous', () => {
    const named = run(
      `import { Text } from 'react-native';
       export default function Header() { return <Text>Shop</Text>; }`,
      '/project/src/components/Header.tsx',
    );
    expect(collectWraps(named)).toEqual([
      {
        name: 'Header',
        file: '/project/src/components/Header.tsx',
        relativeFile: 'src/components/Header.tsx',
        id: 'src/components/Header.tsx#Header',
        signature: '',
        importSources: ['react-native'],
      },
    ]);

    const anonymous = run(
      `import { Text } from 'react-native';
       export default () => <Text>Shop</Text>;`,
      '/project/src/components/Header.tsx',
    );
    expect(collectWraps(anonymous).map((m) => m.name)).toEqual(['Header']);
  });

  it('wraps components exported through an export list', () => {
    const code = run(`
      import { Text } from 'react-native';
      function Row() { return <Text>row</Text>; }
      const Chip = () => <Text>chip</Text>;
      export { Row, Chip };
    `);

    expect(collectWraps(code).map((m) => m.name)).toEqual(['Row', 'Chip']);
  });

  it('does not wrap twice when run again on its own output', () => {
    const source = `
      import { Text } from 'react-native';
      export function Card() { return <Text>Card</Text>; }
    `;
    const once = run(source);
    const twice = run(once);
    expect(wrapCount(once)).toBe(1);
    expect(wrapCount(twice)).toBe(1);
  });

  it('is a no-op in production', () => {
    const source = `
      import { Text } from 'react-native';
      export function Card() { return <Text>Card</Text>; }
    `;
    const result = transformSync(source, {
      filename: CARD_FILE,
      babelrc: false,
      configFile: false,
      envName: 'production',
      presets: [
        [presetTypescript, { isTSX: true, allExtensions: true }],
        [presetReact, { runtime: 'automatic' }],
      ],
      plugins: [[swipeBabelPlugin, { root: ROOT }]],
    });
    expect(wrapCount(result?.code ?? '')).toBe(0);
    expect(result?.code ?? '').not.toContain('swipeWrap');
  });

  it('adds the runtime import even when the file imports nothing', () => {
    const code = run(`export function Card() { return null; }`);
    expect(wrapCount(code)).toBe(1);
    expect(code).toContain('swipeWrap');
    expect(code).toMatch(/from ['"]expo-swipe['"]/);
  });

  it('leaves expo-swipe own files in node_modules alone', () => {
    const code = run(
      `import { Text } from 'react-native';
       export function Card() { return <Text>Card</Text>; }`,
      '/project/node_modules/expo-swipe/dist/client/src/index.js',
    );
    expect(wrapCount(code)).toBe(0);
    expect(code).not.toContain('swipeWrap');
  });

  it('leaves files outside the configured root alone', () => {
    const code = run(
      `import { Text } from 'react-native';
       export function Internal() { return <Text>x</Text>; }`,
      '/elsewhere/pkg/Internal.tsx',
    );
    expect(wrapCount(code)).toBe(0);
    expect(code).not.toContain('swipeWrap');
  });
});

type ModuleExports = Record<string, unknown>;

// Runs the transformed file the way Metro does, with the given modules.
function load(code: string, filename = CARD_FILE, modules: Record<string, ModuleExports> = {}) {
  const compiled = transformSync(run(code, filename), {
    babelrc: false,
    configFile: false,
    plugins: [transformCommonJs as PluginItem],
  })!.code!;
  const requested: string[] = [];
  const known: Record<string, ModuleExports> = {
    'expo-swipe': { swipeWrap: (component: unknown, meta: { name: string }) => Object.assign(() => component, { wrapped: meta.name }) },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
    'react-native': { View: 'View', Text: 'Text' },
    react: { memo: (inner: unknown) => ({ inner }) },
    ...modules,
  };
  const requireModule = (source: string) => {
    requested.push(source);
    if (!known[source]) throw new Error(`Unable to resolve module ${source}`);
    return known[source];
  };
  const module = { exports: {} as ModuleExports };
  new Function('require', 'module', 'exports', compiled)(requireModule, module, module.exports);
  return { exports: module.exports, requested };
}

describe('swipe babel plugin output at runtime', () => {
  const FUNCTION = `function Card() { return <View />; }`;
  const IMPORT = `import { View } from 'react-native';\n`;

  it.each([
    ['a default export above the function', `export default Card;\n${FUNCTION}`],
    ['an export list above the function', `export { Card as default };\n${FUNCTION}`],
    ['a static property on a default function', `export default ${FUNCTION}\nCard.options = { title: 'Card' };`],
    ['a static property above an exported function', `Card.options = { title: 'Card' };\nexport ${FUNCTION}\nexport default Card;`],
  ])('keeps the function usable with %s', (_label, body) => {
    const { exports } = load(IMPORT + body);
    expect(exports.default).toMatchObject({ wrapped: 'Card' });
    if (body.includes('options')) expect(exports.default).toMatchObject({ options: { title: 'Card' } });
  });

  it('keeps a function usable by a wrapper above it', () => {
    const { exports } = load(`import { memo } from 'react';\n${IMPORT}export const Fast = memo(Card);\nexport ${FUNCTION}`);
    expect(exports.Fast).toEqual({ inner: exports.Card });
    expect(exports.Card).toMatchObject({ wrapped: 'Card' });
  });

  it.each([
    ['import type', `import type { Item } from './types';`],
    ['only inline type names', `import { type Item } from './types';`],
  ])('does not load a module the file takes types from with %s', (_label, typeImport) => {
    const code = `${IMPORT}${typeImport}\nexport function Card({ item }: { item: Item }) { return <View />; }`;
    expect(load(code).requested).not.toContain('./types');
    expect(collectWraps(run(code))[0].importSources).toEqual(['react-native', './types']);
  });

  it.each([['react'], ['react-native']])('still gives versions %s when the file only takes types from it', (source) => {
    const code = `import type { Item } from '${source}';\nexport function Card(props: Item) { return null; }`;
    expect(load(code).requested).toContain(source);
    expect(run(code)).not.toContain('module: {}');
  });

  it('keeps the runtime module when a type import of the same source follows it', () => {
    const code = `import { View } from './ui';\nimport type { ViewProps } from './ui';\nexport function Card(props: ViewProps) { return <View />; }`;
    const compiled = run(code);
    expect(compiled).not.toContain('module: {}');
    expect(compiled.match(/from ['"]\.\/ui['"]/g)).toHaveLength(2);
  });

  it('adds nothing to a file without components', () => {
    const code = `import { format } from './format';\nexport const price = (value: number) => format(value);`;
    expect(run(code)).not.toContain('__swipe');
  });
});

describe('swipe babel plugin on functions that are not components', () => {
  it.each([
    ['an API route', 'app/items+api.ts', `export function GET() { return Response.json([]); }`],
    ['an async API route', 'app/items+api.ts', `export async function POST() { return Response.json([]); }`],
    ['server middleware', 'app/+middleware.ts', `export default function middleware() {}`],
    ['the static HTML shell', 'app/+html.tsx', `export default function Root() { return <html />; }`],
    ['an async function', 'src/Load.ts', `export async function Load() { return 1; }`],
    ['a generator', 'src/Steps.ts', `export function* Steps() { yield 1; }`],
    ['a default utility', 'src/formatPrice.ts', `export default function formatPrice(value: number) { return String(value); }`],
    ['a default hook', 'src/useTotal.ts', `export default function useTotal() { return 1; }`],
    ['a default hook that returns JSX', 'src/useBadge.tsx', `export default function useBadge() { return <b />; }`],
    ['an anonymous default utility', 'src/sum.ts', `export default (a: number, b: number) => a + b;`],
    ['an async default', 'src/Task.ts', `export default async () => 1;`],
  ])('leaves %s alone', (_label, file, code) => {
    const output = run(code, `/project/${file}`);
    expect(wrapCount(output)).toBe(0);
    expect(output).not.toContain('swipeWrap');
  });

  it.each([
    ['app/index.tsx', `export default () => <b />;`, 'index'],
    ['app/[id].tsx', `export default function () { return <b />; }`, '[id]'],
    ['app/+not-found.tsx', `export default function NotFound() { return <b />; }`, 'NotFound'],
    ['src/header.tsx', `export default function header() { return <b />; }`, 'header'],
    ['src/Empty.tsx', `export default function Empty() { return null; }`, 'Empty'],
  ])('still wraps the component in %s', (file, code, name) => {
    expect(collectWraps(run(code, `/project/${file}`)).map((meta) => meta.name)).toEqual([name]);
  });
});
