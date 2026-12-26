import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { announcements, reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import type { DevToolsHook, InspectorViewData } from './inspector';
import { useModalSheet } from './modalSheet';
import { clearPairing, setPairing, setPairingStorage } from './pairing';
import { registerComponent } from './registry';
import type { SwipeContextValue } from './SwipeProvider';
import type { SwipeMeta } from './types';

mock.module('react-native', () => reactNativeStub);
const { SwipeProvider } = await import('./SwipeProvider');
const { usePoolStatus } = await import('./usePoolStatus');

const SERVER = 'http://127.0.0.1:9';
const devTools = globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevToolsHook };
const realHook = devTools.__REACT_DEVTOOLS_GLOBAL_HOOK__;
const realFetch = globalThis.fetch;
const realInitialUrl = reactNativeStub.Linking.getInitialURL;

type Tap = { x: number; answer: (name: string) => void; miss: () => void };
let taps: Tap[] = [];

function metaFor(name: string): SwipeMeta {
  return {
    id: `src/${name}.tsx#${name}`,
    file: `/app/src/${name}.tsx`,
    relativeFile: `src/${name}.tsx`,
    name,
    signature: '',
    imports: [],
  };
}

function settle(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function openProvider() {
  const props = { children: null, serverUrl: SERVER, onDevice: false };
  const provider = renderHook(() => SwipeProvider(props));
  const context = () =>
    findElement(provider.current, (item) => 'value' in item && 'children' in item)?.value as SwipeContextValue;
  const press = (testID: string) =>
    (findElement(provider.current, (item) => item.testID === testID)?.onPress as () => void)();
  return { provider, context, press };
}

beforeEach(() => {
  announcements.length = 0;
  taps = [];
  for (const name of ['First', 'Second']) registerComponent(metaFor(name), () => null);
  devTools.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map([
      [
        1,
        {
          rendererConfig: {
            getInspectorDataForViewAtPoint: (
              _view: unknown,
              x: number,
              _y: number,
              callback: (data: InspectorViewData) => boolean | void,
            ) => {
              taps.push({
                x,
                answer: (name) =>
                  callback({
                    closestInstance: { type: { __swipeMeta: metaFor(name) } },
                    frame: { left: 0, top: 0, width: 10, height: 10 },
                    hierarchy: [{ name }],
                  }),
                miss: () => callback({ frame: { left: 0, top: 0, width: 10, height: 10 }, hierarchy: [{ name: 'View' }] }),
              });
            },
          },
        },
      ],
    ]),
  };
});

afterEach(() => {
  devTools.__REACT_DEVTOOLS_GLOBAL_HOOK__ = realHook;
  globalThis.fetch = realFetch;
  reactNativeStub.Linking.getInitialURL = realInitialUrl;
  clearPairing();
  setPairingStorage(null);
});

describe('SwipeProvider toggle', () => {
  it('says what the round button does while Swipe is off', async () => {
    const { provider, press } = openProvider();
    await settle();
    const toggle = () => findElement(provider.current, (item) => item.testID === 'swipe-toggle');
    expect(toggle()?.accessibilityLabel).toBe('Turn on Swipe');
    press('swipe-toggle');
    await settle();
    expect(toggle()).toBeNull();
    provider.unmount();
  });
});

describe('SwipeProvider behind a sheet', () => {
  it('hides the app from TalkBack while a sheet is open', async () => {
    const { provider } = openProvider();
    await settle();
    const app = () => findElement(provider.current, (item) => item.collapsable === false)?.importantForAccessibility;
    expect(app()).toBe('auto');
    const sheet = renderHook(() => useModalSheet(true));
    await settle();
    expect(app()).toBe('no-hide-descendants');
    sheet.unmount();
    await settle();
    expect(app()).toBe('auto');
    provider.unmount();
  });
});

describe('SwipeProvider announcements', () => {
  it('speaks turning on, selecting, missing and turning off', async () => {
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    void context().inspect(1, 1);
    taps[0].answer('First');
    await settle();
    void context().inspect(2, 2);
    taps[1].miss();
    await settle();
    void context().inspect(3, 3);
    taps[2].miss();
    await settle();
    const bubble = findElement(provider.current, (item) => 'onToggleOff' in item);
    (bubble?.onToggleOff as () => void)();
    await settle();
    expect(announcements).toEqual([
      'Swipe is on. Choose a component.',
      'First selected',
      'No Swipe component here',
      'No Swipe component here',
      'Swipe is off',
    ]);
    provider.unmount();
  });

  it('speaks when the server stops accepting this phone', async () => {
    setPairing({ serverUrl: SERVER, token: 'test-token', expiresAt: Date.now() + 60_000 } as Parameters<typeof setPairing>[0]);
    const { provider } = openProvider();
    await settle();
    expect(announcements).toEqual([]);
    clearPairing();
    await settle();
    expect(announcements).toEqual(['No longer paired with the Swipe server']);
    provider.unmount();
  });
});

describe('SwipeProvider selection', () => {
  it('keeps the latest tap selected when an earlier tap is answered last', async () => {
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    void context().inspect(1, 1);
    void context().inspect(2, 2);
    taps[1].answer('Second');
    await settle();
    expect(context().selection?.meta.name).toBe('Second');
    taps[0].answer('First');
    await settle();
    expect(context().selection?.meta.name).toBe('Second');
    provider.unmount();
  });

  it('selects nothing when a tap is answered after Swipe is turned off', async () => {
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    void context().inspect(1, 1);
    const bubble = findElement(provider.current, (item) => 'onToggleOff' in item);
    (bubble?.onToggleOff as () => void)();
    await settle();
    expect(context().enabled).toBe(false);
    taps[0].answer('First');
    await settle();
    expect(context().selection).toBeNull();
    provider.unmount();
  });

  it('stops outlining a component once its delete is kept, until the next selection', async () => {
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    const outlined = () =>
      (findElement(provider.current, (item) => 'onTouchPoint' in item)?.selection as { meta: SwipeMeta } | null)?.meta.name;
    const select = async (name: string) => {
      void context().inspect(1, 1);
      taps.at(-1)!.answer(name);
      await settle();
    };
    await select('First');
    expect(outlined()).toBe('First');
    const panel = () => findElement(provider.current, (item) => 'onDeleted' in item);
    (panel()?.onDeleted as () => void)();
    await settle();
    expect(outlined()).toBeUndefined();
    expect(panel()).not.toBeNull();
    await select('First');
    expect(outlined()).toBe('First');
    provider.unmount();
  });
});

describe('SwipeProvider app actions', () => {
  it('does not open New screen when the app files arrive after Swipe is turned off', async () => {
    let answerFiles: (response: Response) => void = () => {};
    const files = { theme: null, layout: { relativeFile: 'app/_layout.tsx', name: 'Layout' } };
    globalThis.fetch = (async (input: string | URL | Request) =>
      new URL(String(input)).pathname === '/app/inspect'
        ? new Promise<Response>((resolve) => (answerFiles = resolve))
        : Response.json({}, { status: 404 })) as typeof fetch;
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    void context().inspect(1, 1);
    taps[0].answer('First');
    await settle();
    const panel = findElement(provider.current, (item) => 'onAppAction' in item);
    (panel?.onAppAction as (kind: string) => void)('Screen');
    await settle();
    (panel?.onSwipeOff as () => void)();
    answerFiles(Response.json(files));
    await settle();
    press('swipe-toggle');
    await settle();
    expect(findElement(provider.current, (item) => 'layoutMeta' in item)).toBeNull();
    provider.unmount();
  });

  it('says why the app files could not be read without the internal prefix', async () => {
    globalThis.fetch = (async () => Response.json({ error: 'No app folder found.' }, { status: 500 })) as unknown as typeof fetch;
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    void context().inspect(1, 1);
    taps[0].answer('First');
    await settle();
    const panel = () => findElement(provider.current, (item) => 'onAppAction' in item);
    (panel()?.onAppAction as (kind: string) => void)('Theme');
    await settle();
    expect(panel()?.appError).toBe('No app folder found.');
    expect(announcements).toContain('No app folder found.');
    provider.unmount();
  });
});

describe('SwipeProvider pairing link', () => {
  const notice = (tree: unknown) =>
    findElement(tree, (item) => item.testID === 'pair-confirmation') as { children?: { props: { children: string } } } | null;

  function serveCode(answers: Response[]) {
    reactNativeStub.Linking.getInitialURL = (async () =>
      `expo-swipe://pair?server=${encodeURIComponent(SERVER)}#code=abc`) as unknown as typeof realInitialUrl;
    globalThis.fetch = (async () => answers.shift() ?? Response.json({}, { status: 404 })) as unknown as typeof fetch;
  }
  const accepted = () => Response.json({ token: 'test-token' });
  const refused = () => Response.json({ error: 'code already used' }, { status: 401 });

  it('stays quiet when the provider mounts again and the link that paired it was used already', async () => {
    serveCode([accepted(), refused()]);
    const first = openProvider();
    await settle(20);
    expect(notice(first.provider.current)?.children?.props.children).toContain('Paired with Swipe');
    expect(announcements).toEqual(['Paired with Swipe at 127.0.0.1:9']);
    first.provider.unmount();
    const second = openProvider();
    await settle(20);
    expect(notice(second.provider.current)).toBeNull();
    second.provider.unmount();
  });

  it('reports a refused link when the app is not paired', async () => {
    serveCode([refused()]);
    const { provider } = openProvider();
    await settle(20);
    expect(notice(provider.current)?.children?.props.children).toContain('code already used');
    expect(announcements).toEqual([expect.stringContaining('code already used')]);
    provider.unmount();
  });
});

describe('SwipeProvider server address', () => {
  it('keeps the paired server while it does not answer and a local server does', async () => {
    const paired = 'https://swipe.example.com';
    setPairing({ serverUrl: paired, token: 'test-token' });
    globalThis.fetch = (async (input: string | URL | Request) => {
      await settle(1);
      if (String(input).startsWith(paired)) throw new Error('Network request failed');
      return Response.json({ ready: true, warm: 4, total: 4 });
    }) as typeof fetch;
    const { provider, context, press } = openProvider();
    await settle();
    press('swipe-toggle');
    await settle();
    void context().inspect(1, 1);
    taps[0].answer('First');
    await settle();
    const addresses: string[] = [];
    const pool = renderHook(() => {
      const panel = findElement(provider.current, (item) => 'onServerUrlChange' in item) as {
        serverUrl: string;
        onServerUrlChange: (url: string) => void;
      };
      if (addresses.at(-1) !== panel.serverUrl) addresses.push(panel.serverUrl);
      return usePoolStatus(panel.serverUrl, null, panel.onServerUrlChange);
    });
    for (let turn = 0; turn < 20; turn += 1) {
      await settle(2);
      pool.rerender();
    }
    pool.unmount();
    provider.unmount();
    expect(addresses).toEqual([paired]);
  });
});
