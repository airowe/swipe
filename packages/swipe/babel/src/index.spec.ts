import { transformSync, type PluginItem } from '@babel/core';
import transformModulesCommonjs from '@babel/plugin-transform-modules-commonjs';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import { parse } from '@babel/parser';
import traverse, { type NodePath } from '@babel/traverse';
import type { CallExpression, ObjectExpression, ObjectProperty, StringLiteral } from '@babel/types';
import { describe, expect, it } from 'bun:test';
import swipeBabelPlugin from './index';

const ROOT = '/project';
const CARD_FILE = '/project/src/components/Card.tsx';

type LoadedImport = { source: string; module: Record<string, unknown> };

// Runs the plugin output the way Metro loads a module and returns the imports
// recorded for the component it wraps.
function loadedImports(code: string, modules: Record<string, unknown>): LoadedImport[] {
  const compiled = transformSync(run(code), {
    babelrc: false,
    configFile: false,
    plugins: [transformModulesCommonjs as PluginItem],
  });
  let imports: LoadedImport[] = [];
  const swipeWrap = (component: unknown, meta: { imports: LoadedImport[] }) => {
    imports = meta.imports;
    return component;
  };
  const load = (source: string) => (source === 'expo-swipe' ? { __esModule: true, swipeWrap } : modules[source]);
  new Function('require', 'exports', compiled?.code ?? '')(load, {});
  return imports;
}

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

  it('gives the runtime every imported module, with all its exports', () => {
    const react = { useState: () => [0], useRef: () => null };
    const reactNative = { View: 'View', Pressable: 'Pressable' };
    const badge = { __esModule: true, Badge: 'Badge', BadgeRow: 'BadgeRow' };
    const imports = loadedImports(
      `import { useState } from 'react';
       import { View } from 'react-native';
       import { Badge } from './Badge';
       export function Card() { useState(0); return [View, Badge]; }`,
      { react, 'react-native': reactNative, './Badge': badge },
    );

    expect(imports.map((entry) => entry.source)).toEqual(['react', 'react-native', './Badge']);
    expect(imports[0].module.useRef).toBe(react.useRef);
    expect(imports[1].module.Pressable).toBe('Pressable');
    expect(imports[2].module).toBe(badge);
  });

  it.each(['react', 'react-native'])('does not copy the exports of %s when a module loads', (source) => {
    const shared = { View: 'View' };
    const imports = loadedImports(
      `import { View } from '${source}';
       export function Card() { return View; }`,
      { [source]: shared },
    );

    expect(imports[0].module).toBe(shared);
  });
});
