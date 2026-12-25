import { transformSync, type PluginItem } from '@babel/core';
import transformModulesCommonjs from '@babel/plugin-transform-modules-commonjs';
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
       export function Card() { return <View />; }`,
      { [source]: shared },
    );

    expect(imports[0].module).toBe(shared);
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
    'expo-swipe': {
      swipeWrap: (component: unknown, meta: { name: string }) => Object.assign(() => component, { wrapped: meta.name }),
      swipeUsage: (element: unknown) => element,
    },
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
    ['an anonymous default that renders nothing', 'src/nothing.ts', `export default () => null;`],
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

describe('swipe babel plugin on PascalCase functions', () => {
  const names = (code: string, file = 'src/file.tsx') => collectWraps(run(code, `/project/${file}`)).map((meta) => meta.name);

  it.each([
    ['a factory that returns an object', `export function ApiClient(url: string) { return { get: () => fetch(url) }; }`],
    ['a factory that returns an object or null', `export function ParseUser(id: string) { if (!id) return null; return { id }; }`],
    ['a factory whose object holds JSX', `export const TabOptions = () => ({ icon: () => <Icon /> });`],
    ['a factory that returns an instance', `export const Client = (url: string) => new HttpClient(url);`],
    ['a factory that calls another factory', `import { createClient } from './api';\nexport function Client() { return createClient(); }`],
    ['a style factory', `import { StyleSheet } from 'react-native';\nexport function Styles(size: number) { return StyleSheet.create({ box: { width: size } }); }`],
    ['a higher-order component', `export function WithTheme(Inner: any) { return function Themed(props: any) { return <Inner {...props} />; }; }`],
    ['a higher-order component that names its result', `export function WithTheme(Inner: any) { const Themed = () => <Inner />; return Themed; }`],
    ['a default higher-order component', `export default function withTheme(Inner: any) { return (props: any) => <Inner {...props} />; }`],
    ['a factory of memo components', `import { memo } from 'react';\nexport function MakeRow() { return memo(() => <Row />); }`],
    ['a constructor function', `export function Point(this: any, x: number) { this.x = x; }`],
    ['a constructor function that returns null', `export function Point(this: any, x: number) { this.x = x; return null; }`],
    ['an async function that returns JSX', `export async function Page() { return <b />; }`],
    ['a function that returns JSX or an object', `export function Cell(on: any) { if (on) return <b />; return { on }; }`],
    ['a search that returns null or something unknown', `export function Find(id: string) { if (!id) return null; return lookup(id); }`],
    ['a function that calls itself', `export function Last(node: any): any { return node ? Last(node.next) : null; }`],
    ['a function the file constructs', `export function Store() { return null; }\nexport const store = new (Store as any)();\nnew Store();`],
    ['a function with prototype methods', `export function Queue() { return null; }\nQueue.prototype.push = function () {};`],
    ['a converter to a string', `export const Capitalize = (text: string) => text.toUpperCase();`],
    ['a converter that calls a global', `export const Price = (value: number) => String(value);`],
    ['a function that returns nothing', `export function Init() { start(); }`],
    ['a function that opens JSX and returns nothing', `export function ShowToast() { show(<Toast />); }`],
    ['a lookup', `import { themes } from './themes';\nexport const ThemeFor = (mode: string) => themes[mode];`],
    ['a factory exported in a list', `function Api() { return { a: 1 }; }\nexport { Api };`],
    ['a default factory', `export default function Api() { return { a: 1 }; }`],
    ['a default factory exported by name', `const Api = () => ({ a: 1 });\nexport default Api;`],
  ])('leaves %s alone', (_label, code) => {
    expect(names(code)).toEqual([]);
    expect(run(code)).not.toContain('__swipe');
  });

  it.each([
    ['null', `export function Card() { return null; }`],
    ['JSX or null', `export function Card({ on }: any) { if (!on) return null; return <b />; }`],
    ['a conditional', `export const Card = ({ on }: any) => (on ? <b /> : null);`],
    ['a logical expression', `export const Card = ({ on }: any) => on && <b />;`],
    ['JSX behind an imported flag', `import { flags } from './flags';\nexport const Card = () => flags.on && <b />;`],
    ['JSX next to a callback that returns an object', `export function Card() { const style = () => { return { a: 1 }; }; return <b style={style()} />; }`],
    ['a fallback', `export const Card = ({ icon }: any) => icon ?? <b />;`],
    ['an imported component call', `import { Row } from './Row';\nexport function Card(props: any) { return Row(props); }`],
    ['a local component call', `const Row = () => <b />;\nexport function Card() { return Row(); }`],
    ['an exported component call', `export function Row() { return <b />; }\nexport function Card() { return Row(); }`],
    ['a local helper call', `const body = () => <b />;\nexport function Card() { return body(); }`],
    ['a render helper', `import { renderRow } from './rows';\nexport function Card() { return renderRow(); }`],
    ['a render prop', `export function Card({ children }: any) { return children(1); }`],
    ['its children', `export function Card({ children }: any) { return children; }`],
    ['its children from props', `export function Card(props: any) { return props.children; }`],
    ['its children taken from props', `export function Card(props: any) { const { children } = props; return children; }`],
    ['another prop', `export const Card = ({ fallback }: any) => fallback;`],
    ['createElement', `import { createElement } from 'react';\nexport function Card() { return createElement('b'); }`],
    ['React.createElement', `import * as React from 'react';\nexport function Card() { return React.createElement('b'); }`],
    ['a portal', `import { createPortal } from 'react-dom';\nexport function Card(p: any) { return createPortal(p.children, p.host); }`],
    ['a mapped list', `export const Card = ({ rows }: any) => rows.map((row: any) => <b key={row} />);`],
    ['a list mapped by name', `const item = () => <b />;\nexport const Card = ({ rows }: any) => rows.map(item);`],
    ['an array of JSX', `export const Card = () => [<b key="a" />];`],
    ['a list it filled', `export function Card() { const rows = []; rows.push(<b />); return rows; }`],
    ['a variable set later', `export function Card({ on }: any) { let body = null; if (on) body = <b />; return body; }`],
    ['JSX with a type assertion', `export const Card = () => (<b />) as any;`],
    ['JSX from a switch', `export function Card({ kind }: any) { switch (kind) { case 1: return <b />; default: return undefined; } }`],
    ['JSX from an object of elements', `const ICONS: any = { a: <b /> };\nexport const Card = ({ name }: any) => ICONS[name];`],
    ['something unknown after a hook', `import { useCard, read } from './card';\nexport function Card() { const card = useCard(); return read(card); }`],
    ['something unknown after a React hook', `import * as React from 'react';\nexport function Card() { const [card] = React.useState(1); return card; }`],
    ['something unknown, typed as an element', `export function Card(): JSX.Element { return load(); }`],
    ['something unknown, typed as a node', `export function Card(): React.ReactNode | null { return load(); }`],
    ['something unknown, typed as a component', `export const Card: React.FC<{ a: string }> = () => load();`],
    ['something unknown, passed to memo', `import { memo } from 'react';\nexport function Card() { return load(); }\nexport default memo(Card);`],
    ['something unknown, passed to forwardRef', `import * as React from 'react';\nexport const Card = () => load();\nexport default React.forwardRef(Card);`],
    ['something unknown, rendered in the file', `export function Card() { return load(); }\nconst list = [<Card />];`],
    ['something unknown, given to a navigator', `export function Card() { return load(); }\nconst screen = <Stack.Screen component={Card} />;`],
    ['something unknown, with a display name', `export function Card() { return load(); }\nCard.displayName = 'Card';`],
  ])('wraps a component that returns %s', (_label, code) => {
    expect(names(code)).toContain('Card');
  });

  it('leaves a factory callable after the transform', () => {
    const { exports } = load(`export function Api(url: string) { return { url }; }\nexport function Card() { return <b />; }`);
    expect((exports.Api as (url: string) => unknown)('x')).toEqual({ url: 'x' });
    expect(exports.Card).toMatchObject({ wrapped: 'Card' });
  });
});

describe('swipe babel plugin on require calls and side-effect imports', () => {
  type SwipeRequireEntry = { source: string; load: () => unknown };
  const metaOf = (code: string, modules: Record<string, ModuleExports> = {}) => {
    const metas: Array<{ requires?: SwipeRequireEntry[]; imports: Array<{ source: string; module: unknown }> }> = [];
    const swipeWrap = (component: unknown, meta: (typeof metas)[number]) => {
      metas.push(meta);
      return component;
    };
    const { requested } = load(code, CARD_FILE, { 'expo-swipe': { swipeWrap }, ...modules });
    return { metas, requested };
  };
  const PHOTO = `const photo = () => require('./photo.png');\n`;
  const CARD = `export function Card() { return <b />; }`;

  it('gives a component the modules its file requires, and loads them only when asked', () => {
    const photo = { uri: 'photo' };
    const { metas, requested } = metaOf(PHOTO + CARD, { './photo.png': photo });
    expect(requested).not.toContain('./photo.png');
    expect(metas[0].requires?.map(({ source }) => source)).toEqual(['./photo.png']);
    expect(metas[0].requires?.[0].load()).toBe(photo);
    expect(requested).toContain('./photo.png');
  });

  it('lists each source once and shares the list between components', () => {
    const code = `${PHOTO}const again = () => [require('./photo.png'), require(\`./icon.png\`)];\n${CARD}\nexport const Row = () => <i />;`;
    const { metas } = metaOf(code);
    expect(metas).toHaveLength(2);
    expect(metas[0].requires?.map(({ source }) => source)).toEqual(['./photo.png', './icon.png']);
    expect(metas[1].requires).toBe(metas[0].requires!);
  });

  it.each([
    ['no require', ''],
    ['a computed require', 'const get = (name: string) => require(name);\n'],
    ['a template with a value', 'const get = (name: string) => require(`./${name}.png`);\n'],
    ['its own require function', `const get = (require: (name: string) => string) => require('./photo.png');\n`],
    ['another method called require', `const get = (loader: any) => loader.require('./photo.png');\n`],
  ])('adds nothing for %s', (_label, code) => {
    expect(metaOf(code + CARD).metas[0]).not.toHaveProperty('requires');
  });

  it.each([
    ['only inside try', `let extra; try { extra = require('./extra'); } catch {}\n`, true],
    ['inside and outside try', `let extra; try { extra = require('./extra'); } catch {}\nconst get = () => require('./extra');\n`, false],
    ['outside try and then inside it', `const get = () => require('./extra');\nlet extra; try { extra = require('./extra'); } catch {}\n`, false],
    ['inside catch', `let extra; try { extra = 1; } catch { extra = require('./extra'); }\n`, false],
  ])('keeps a module optional for Metro when it is required %s', (_label, code, optional) => {
    const thunk = /source: "\.\/extra",\s*load: \(\) => (\{\s*try \{\s*return )?require\("\.\/extra"\)/.exec(run(code + CARD));
    expect(thunk).not.toBeNull();
    expect(thunk![1] !== undefined).toBe(optional);
  });

  it('lists a side-effect import without loading it again', () => {
    const { metas, requested } = metaOf(`import './global.css';\n${CARD}`, { './global.css': {} });
    expect(metas[0].imports).toEqual([{ source: './global.css', module: {} }]);
    expect(requested.filter((source) => source === './global.css')).toHaveLength(1);
  });
});

describe('swipe babel plugin on JSX usages', () => {
  const HASH = /:[0-9a-z]+$/;

  // The start of the source at each place the plugin records.
  function recorded(code: string, options: { filename?: string } = {}): string[] {
    const output = run(code, options.filename);
    return [...output.matchAll(/, "(src\/[^"]+:\d+:[0-9a-z]+)"\)/g)].map(([, place]) => {
      const start = Number(place.replace(HASH, '').split(':').at(-1));
      return /^<[\w.]+/.exec(code.slice(start))![0];
    });
  }

  const card = (jsx: string, imports = '') =>
    `import { View } from 'react-native';\nimport { Badge } from './Badge';\n${imports}export function Card() { return <View>${jsx}</View>; }\n`;

  it.each([
    ['a component', '<Badge />', ['<Badge']],
    ['every usage of it', '<Badge a /><Badge b />', ['<Badge', '<Badge']],
    ['a list callback once', '{[1, 2].map((id) => <Badge key={id} />)}', ['<Badge']],
    ['a member of a namespace', '<UI.Badge />', ['<UI.Badge']],
    ['an element given as a prop without braces', '<UI.Row icon=<Badge /> />', ['<Badge', '<UI.Row']],
    ['no React Native component', '<View /><view />', []],
  ])('records where %s is written', (_label, jsx, expected) => {
    expect(recorded(card(jsx)).sort()).toEqual(expected);
  });

  it.each(['@lingui/react/macro', '@lingui/macro', './text.macro'])('leaves the JSX that the macro %s reads alone', (source) => {
    expect(run(card('<Trans>Hi <Badge /></Trans>', `import { Trans } from '${source}';\n`))).not.toContain('__swipeUsage');
  });

  it('keeps the text around a usage', () => {
    const jsx = `\n  one <Badge /> two\n  <Badge />\n  three\n`;
    const children = (code: string) => /children: \[.*\]/.exec(code)?.[0].replace(/__swipeUsage\((.*?), "src[^"]*"\)/g, '$1');
    const bare = transformSync(card(jsx), { babelrc: false, configFile: false, presets: [[presetReact, { runtime: 'automatic' }]] })!.code!;
    expect(children(run(card(jsx)))).toBe(children(bare)!);
  });

  it('calls nothing when a module loads', () => {
    const calls: unknown[] = [];
    load(card('<Badge />'), CARD_FILE, {
      './Badge': { Badge: 'Badge' },
      'expo-swipe': { swipeWrap: (component: unknown) => component, swipeUsage: (element: unknown) => calls.push(element) },
    });
    expect(calls).toEqual([]);
  });

  it('imports the recorder only when it is used', () => {
    expect(run(card(''))).not.toContain('swipeUsage');
    expect(run(card('<Badge />')).match(/swipeUsage as __swipeUsage/g)).toHaveLength(1);
  });

  it('works through the React Compiler', () => {
    const output = transformSync(`${card('')}function Row({ a }) { return <View><Badge a={a} /></View>; }\n`, {
      filename: CARD_FILE,
      babelrc: false,
      configFile: false,
      presets: [[presetTypescript, { isTSX: true, allExtensions: true }], [presetReact, { runtime: 'automatic' }]],
      plugins: [[swipeBabelPlugin, { root: ROOT }], ['babel-plugin-react-compiler', {}]],
    })!.code!;
    expect(output).toContain('react/compiler-runtime');
    expect(output.match(/__swipeUsage\(.*_jsx\(Badge/g)).toHaveLength(1);
  });
});
