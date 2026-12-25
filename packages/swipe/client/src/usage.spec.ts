import { transformSync, type PluginItem } from '@babel/core';
import transformCommonJs from '@babel/plugin-transform-modules-commonjs';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import { describe, expect, it, mock } from 'bun:test';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import swipeBabelPlugin from '../../babel/src/index';
import { parsePlace } from '../../shared/usagePlace';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderTree } from '../../testing/renderTree';
import { keepDelete } from './adjustClient';
import { findSwipeFiber, type FiberLike } from './fiberWalk';
import { inspectAtPoint } from './inspector';
import { deletedFrames, swipeUsage, usagePlaceOf } from './usage';
import { swipeWrap } from './wrap';

mock.module('react-native', () => reactNativeStub);

type Files = Record<string, string>;
type Module = Record<string, unknown>;
type Tapped = { fiber: FiberLike; props: Record<string, unknown> };

const ROOT = '/app';
const CARD = 'src/Card.tsx';
const HOME = 'app/index.tsx';
const CARD_SOURCE = `import { Probe } from 'probe';\nexport function Card(props) { return <Probe {...props} />; }\n`;
const IMPORT = `import { Card } from '../src/Card';\n`;

function compile(code: string, relativeFile: string): string {
  return transformSync(code, {
    filename: `${ROOT}/${relativeFile}`,
    babelrc: false,
    configFile: false,
    presets: [
      [presetTypescript, { isTSX: true, allExtensions: true }],
      [presetReact, { runtime: 'automatic' }],
    ],
    plugins: [[swipeBabelPlugin, { root: ROOT }], transformCommonJs as PluginItem],
  })!.code!;
}

// Runs an app through the plugin and React Native's renderer. The result holds
// every Card on screen by its id.
async function renderApp(app: Files): Promise<Map<string, Tapped>> {
  const files: Files = { [CARD]: CARD_SOURCE, ...app };
  const onScreen = new Map<string, Tapped>();
  class Probe extends React.Component<Record<string, unknown>> {
    render() {
      const fiber = (this as unknown as { _reactInternals: FiberLike })._reactInternals;
      onScreen.set(String(this.props.id), { fiber, props: this.props });
      return null;
    }
  }
  const loaded = new Map<string, Module>();
  const load = (relativeFile: string): Module => {
    const known = loaded.get(relativeFile);
    if (known) return known;
    const exports: Module = {};
    loaded.set(relativeFile, exports);
    const external: Module = {
      react: React,
      'react/jsx-runtime': jsxRuntime,
      'react-native': { View: 'View' },
      'expo-swipe': { swipeWrap, swipeUsage },
      probe: { Probe },
    };
    const requireModule = (source: string) =>
      external[source] ?? load(`${source.replace('../', '')}.tsx`);
    new Function('require', 'exports', compile(files[relativeFile], relativeFile))(requireModule, exports);
    return exports;
  };
  const Home = load(HOME).default as React.ComponentType;
  renderTree(React.createElement(Home));
  await rendered();
  return onScreen;
}

const rendered = () => new Promise((resolve) => setTimeout(resolve, 20));

async function tap(onScreen: Map<string, Tapped>, id: string) {
  const fiber = onScreen.get(id)?.fiber;
  const viewData = { closestInstance: fiber, frame: { left: 0, top: 0, width: 1, height: 1 }, hierarchy: [{ name: 'Card' }] };
  const renderer = {
    rendererConfig: {
      getInspectorDataForViewAtPoint: (_view: unknown, _x: number, _y: number, done: (data: typeof viewData) => unknown) => void done(viewData),
    },
  };
  return inspectAtPoint(null, 0, 0, { hook: { renderers: new Map([[1, renderer]]) } });
}

// What the element at the tapped instance's place looks like in the source.
async function tappedSource(app: Files, id: string): Promise<string | null> {
  const place = parsePlace((await tap(await renderApp(app), id))?.usage);
  return place && `${place.relativeFile}: ${app[place.relativeFile].slice(place.start).split('/>')[0]}/>`;
}

const page = (jsx: string, imports = IMPORT) => `${imports}export default function Home() { return <>${jsx}</>; }\n`;

describe('the tapped usage', () => {
  it.each([
    ['one of three in a file', 'b', page('<Card id="a" /><Card id="b" /><Card id="c" />'), `${HOME}: <Card id="b" />`],
    ['a list row', '2', page('<Card id="a" />{[1, 2].map((id) => <Card key={id} id={id} />)}'), `${HOME}: <Card key={id} id={id} />`],
    ['a conditional one', 'b', page('{false && <Card id="a" />}{true && <Card id="b" />}'), `${HOME}: <Card id="b" />`],
    ['a branch of a ternary', 'b', page('{false ? <Card id="a" /> : <Card id="b" />}'), `${HOME}: <Card id="b" />`],
    ['one from a plain function', 'a', `${IMPORT}const row = () => <Card id="a" />;\nexport default function Home() { return row(); }\n`, `${HOME}: <Card id="a" />`],
    ['one given as a prop', 'a', page('<Box icon={<Card id="a" />} />', `${IMPORT}const Box = ({ icon }) => icon;\n`), `${HOME}: <Card id="a" />`],
    ['one made outside the component', 'a', page('{card}', `${IMPORT}const card = <Card id="a" />;\n`), `${HOME}: <Card id="a" />`],
  ])('is %s', async (_label, id, source, expected) => {
    expect(await tappedSource({ [HOME]: source }, id)).toBe(expected);
  });

  const LAYOUT = `import { Card } from '../src/Card';\nexport function Layout({ children }) { return <>{children}<Card id="footer" /></>; }\n`;
  const TWO_PARENTS = { [HOME]: page('<Layout><Card id="body" /></Layout>', `${IMPORT}import { Layout } from '../src/Layout';\n`), 'src/Layout.tsx': LAYOUT };

  it.each([
    ['body', `${HOME}: <Card id="body" />`],
    ['footer', 'src/Layout.tsx: <Card id="footer" />'],
  ])('is in the file that wrote %s, not in the one that shows it', async (id, expected) => {
    expect(await tappedSource(TWO_PARENTS, id)).toBe(expected);
  });

  it.each([
    ['memo', 'memo(Inner)'],
    ['memo with a comparison', 'memo(Inner, () => false)'],
  ])('is known for a component in %s', async (_label, wrapped) => {
    const card = `import { memo } from 'react';\nimport { Probe } from 'probe';\nexport function Inner(props) { return <Probe {...props} />; }\nexport const Card = ${wrapped};\n`;
    expect(await tappedSource({ [CARD]: card, [HOME]: page('<Card id="a" /><Card id="b" />') }, 'b')).toBe(`${HOME}: <Card id="b" />`);
  });

  it.each([
    ['a parent that is not wrapped', { [HOME]: `import { Component } from 'react';\n${IMPORT}export default class Home extends Component { render() { return <Card id="a" />; } }\n` }],
    ['a clone', { [HOME]: page('{cloneElement(<Card />, { id: "a" })}', `import { cloneElement } from 'react';\n${IMPORT}`) }],
    ['createElement', { [HOME]: page('{createElement(Card, { id: "a" })}', `import { createElement } from 'react';\n${IMPORT}`) }],
  ])('is unknown for %s', async (_label, app) => {
    const selected = await tap(await renderApp(app), 'a');
    expect(selected?.meta.name).toBe('Card');
    expect(selected).not.toHaveProperty('usage');
  });

  it('is sent with the delete, and left out when unknown', async () => {
    const usage = (await tap(await renderApp({ [HOME]: page('<Card id="a" />') }), 'a'))?.usage;
    expect(usage).toStartWith(`${HOME}:`);
    const bodies: unknown[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ file: HOME, diff: '' });
    }) as unknown as typeof fetch;
    const request = { serverUrl: 'http://127.0.0.1:9', relativeFile: CARD, name: 'Card' };
    await keepDelete({ ...request, usage }, fetchFn);
    await keepDelete(request, fetchFn);
    expect(bodies).toEqual([{ relativeFile: CARD, name: 'Card', usage }, { relativeFile: CARD, name: 'Card' }]);
  });
});

describe('recording a usage', () => {
  it('gives the component only the props it was written with', async () => {
    const { props } = (await renderApp({ [HOME]: page('<Card id="a" label="x" />') })).get('a')!;
    expect(Reflect.ownKeys(props)).toEqual(['id', 'label']);
  });

  it('returns the element itself, unchanged', () => {
    const element = React.createElement('View', { a: 1 });
    const before = { ...element };
    expect(swipeUsage(element, 'App.tsx:1:a')).toBe(element);
    expect({ ...element }).toEqual(before);
  });

  it.each([null, undefined, 'text', 3, {}])('lets %p through', (value) => {
    expect(swipeUsage(value, 'App.tsx:1:a')).toBe(value);
  });

  it('lets memo skip a render when the props are equal, and still knows the usage', async () => {
    let renders = 0;
    let update: (value: number) => void = () => {};
    const Row = React.memo(function Row({ id }: { id: string }) {
      renders += 1;
      return React.createElement('View', { testID: id });
    });
    let fiber: FiberLike | undefined;
    class Watch extends React.Component<{ children: React.ReactNode }> {
      render() {
        fiber = (this as unknown as { _reactInternals: FiberLike })._reactInternals;
        return this.props.children;
      }
    }
    function Parent() {
      const [, set] = React.useState(0);
      update = set;
      return React.createElement(Watch, null, swipeUsage(React.createElement(Row, { id: 'a' }), 'App.tsx:1:a'));
    }
    renderTree(React.createElement(Parent));
    await rendered();
    update(1);
    await rendered();
    expect(renders).toBe(1);
    expect(usagePlaceOf(fiber?.child)).toBe('App.tsx:1:a');
  });
});

describe('the frames a delete takes away', () => {
  const tapped = { left: 1, top: 2, width: 3, height: 4 };
  const row = { x: 5, y: 6, width: 7, height: 8 };

  it.each([
    ['the rows of the same list', 'a:1:x', [{ ...row, usage: 'a:1:x' }], [tapped, { left: 5, top: 6, width: 7, height: 8 }]],
    ['not another usage', 'a:1:x', [{ ...row, usage: 'a:9:x' }, row], [tapped]],
    ['only the tapped one when the usage is unknown', undefined, [row], [tapped]],
  ])('are %s', (_label, usage, others, expected) => {
    expect(deletedFrames(tapped, usage, others)).toEqual(expected);
  });
});

describe('findSwipeFiber', () => {
  it('finds the wrapped component a tapped view belongs to', async () => {
    const { fiber } = (await renderApp({ [HOME]: page('<Card id="a" />') })).get('a')!;
    expect((findSwipeFiber(fiber)?.type as { displayName?: string }).displayName).toBe('Swipe(Card)');
  });
});
