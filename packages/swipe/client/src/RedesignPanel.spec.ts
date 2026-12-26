import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { announcements, emitKeyboard, pressBack, reactNativeStub, setWindow } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import { chromeCoverHeight, pillBottomOffset, pillContentMaxHeight } from './redesignPanelLayout';
import { getCurrentImpl, registerComponent } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';

mock.module('react-native', () => reactNativeStub);
const { dispatchMenu, resetMenuState } = await import('./menuState');
const { RedesignPanel } = await import('./RedesignPanel');

type PanelProps = Parameters<typeof RedesignPanel>[0];

const SERVER = 'http://127.0.0.1:9';
const original: SwipeImpl = () => null;
const redesigned: SwipeImpl = () => null;
const meta: SwipeMeta = {
  id: 'src/Card.tsx#Card',
  file: '/app/src/Card.tsx',
  relativeFile: 'src/Card.tsx',
  name: 'Card',
  signature: '',
  imports: [],
};
const version = { index: 0, code: '', source: '', signature: '', name: 'Card', direction: 'Bold' };

const realFetch = globalThis.fetch;
let answerPoll: (body: unknown) => void = () => {};
let answerMobbin: (body: unknown) => void = () => {};
let answerScreenshot: (body: unknown) => void = () => {};
let requests: string[] = [];
let complaints: string[] = [];
let histories: Array<Array<{ text: string }>> = [];
let refusals = 0;

function settle(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function openPanel(overrides: Partial<PanelProps> = {}) {
  const props: PanelProps = {
    meta,
    frame: { left: 0, top: 0, width: 100, height: 100 },
    serverUrl: SERVER,
    metroOrigin: null,
    onServerUrlChange: () => {},
    prepareVersion: async () => redesigned,
    onDismiss: () => {},
    onVersionsShowingChange: () => {},
    onVersionShown: () => {},
    ...overrides,
  };
  const panel = renderHook(() => RedesignPanel(props));
  const press = (tool: string) => {
    const toolbar = findElement(panel.current, (item) => 'activeTool' in item);
    (toolbar?.onPress as (name: string) => void)(tool);
  };
  const ask = async (text: string) => {
    press('Ask');
    await settle();
    const input = findElement(panel.current, (item) => 'onComplaintChange' in item);
    (input?.onComplaintChange as (value: string) => void)(text);
    await settle();
    const ready = findElement(panel.current, (item) => 'onComplaintChange' in item);
    (ready?.onSubmit as () => void)();
    await settle();
  };
  return { panel, press, ask };
}

beforeEach(() => {
  announcements.length = 0;
  registerComponent(meta, original);
  requests = [];
  complaints = [];
  histories = [];
  refusals = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    if (path === '/health') return Response.json({ ready: true, warm: 4, total: 4 });
    if (path === '/redesign') {
      const body = JSON.parse(String(init?.body)) as { complaint: string; history?: Array<{ text: string }> };
      complaints.push(body.complaint);
      histories.push(body.history ?? []);
      if (complaints.length <= refusals) return Response.json({ error: 'model failed' }, { status: 500 });
      return Response.json({ jobId: 'job-1' });
    }
    if (path === '/mobbin/image') {
      return Response.json(await new Promise((resolve) => (answerMobbin = resolve)));
    }
    if (path === '/screenshot') {
      return Response.json(await new Promise((resolve) => (answerScreenshot = resolve)));
    }
    if (path.startsWith('/jobs/')) {
      return Response.json(await new Promise((resolve) => (answerPoll = resolve)));
    }
    return Response.json({ error: 'not stubbed' }, { status: 404 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('RedesignPanel announcements', () => {
  it('speaks a request from start to the version on screen', async () => {
    const { panel, ask } = openPanel();
    await ask('make it bold');
    answerPoll({ versions: [version], dropped: 0, done: true });
    await settle();
    expect(announcements).toEqual(['Making four versions…', 'Version 1 of 1, Bold', '1 version ready']);
    panel.unmount();
  });

  it('speaks why a request failed', async () => {
    refusals = 1;
    const { panel, ask } = openPanel();
    await ask('make it bold');
    expect(announcements).toEqual(['Making four versions…', expect.stringContaining('model failed')]);
    panel.unmount();
  });
});

describe('RedesignPanel', () => {
  it('shows a version that arrives while the panel is open', async () => {
    const { panel, ask } = openPanel();
    await ask('make it bold');
    answerPoll({ versions: [version], dropped: 0, done: true });
    await settle();
    expect(getCurrentImpl(meta.id)).toBe(redesigned);
    panel.unmount();
  });

  it('does not change the component when a version arrives after the panel closed', async () => {
    const { panel, ask } = openPanel();
    await ask('make it bold');
    panel.unmount();
    answerPoll({ versions: [version], dropped: 0, done: true });
    await settle();
    expect(getCurrentImpl(meta.id)).toBe(original);
  });

  it('puts the component back when the panel closes with unkept versions showing', async () => {
    const { panel, ask } = openPanel();
    await ask('make it bold');
    answerPoll({ versions: [version], dropped: 0, done: true });
    await settle();
    panel.unmount();
    expect(getCurrentImpl(meta.id)).toBe(original);
  });

  it('does not send a request when its link screenshot arrives after the panel closed', async () => {
    const { panel, ask } = openPanel();
    await ask('https://example.com make it like this');
    panel.unmount();
    answerScreenshot({ image: { base64: 'aGk=', mimeType: 'image/png', width: 100, height: 100 } });
    await settle();
    expect(requests).toContain('/screenshot');
    expect(requests).not.toContain('/redesign');
  });

  it.each([
    { recording: true, stops: 1 },
    { recording: false, stops: 0 },
  ])('stops the microphone when it closes: recording $recording', async ({ recording, stops }) => {
    const stop = mock(async () => null);
    const { panel, press } = openPanel({ voice: { start: async () => true, stop } });
    press('Ask');
    await settle();
    if (recording) {
      (findElement(panel.current, (item) => 'onToggleVoice' in item)?.onToggleVoice as () => void)();
      await settle();
    }
    panel.unmount();
    expect(stop).toHaveBeenCalledTimes(stops);
  });

  it('stops a microphone that starts only after the panel closed', async () => {
    let started: (ok: boolean) => void = () => {};
    const stop = mock(async () => null);
    const start = () => new Promise<boolean>((resolve) => (started = resolve));
    const { panel, press } = openPanel({ voice: { start, stop } });
    press('Ask');
    await settle();
    (findElement(panel.current, (item) => 'onToggleVoice' in item)?.onToggleVoice as () => void)();
    panel.unmount();
    started(true);
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it.each([
    { typed: '', sent: 'make it bold' },
    { typed: 'make it round', sent: 'make it round' },
  ])('tries a failed request again, or what was typed since: "$typed"', async ({ typed, sent }) => {
    refusals = 1;
    const { panel, ask } = openPanel();
    await ask('make it bold');
    const input = findElement(panel.current, (item) => 'onComplaintChange' in item);
    (input?.onComplaintChange as (value: string) => void)(typed);
    await settle();
    (findElement(panel.current, (item) => 'onRetry' in item)?.onRetry as () => void)();
    await settle();
    expect(complaints).toEqual(['make it bold', sent]);
    panel.unmount();
  });

  it.each([
    { slow: 'Mobbin screen', start: 'inspiration' },
    { slow: 'link screenshot', start: 'link' },
  ])('keeps a photo picked while a $slow was loading', async ({ start }) => {
    const image = (base64: string) => ({ base64, mimeType: 'image/png', width: 100, height: 100 });
    const { panel, press, ask } = openPanel({ pickImage: async () => image('photo') });
    if (start === 'link') {
      await ask('https://example.com');
    } else {
      press('Ask');
      await settle();
      const extra = findElement(panel.current, (item) => 'onChooseInspiration' in item);
      void (extra?.onChooseInspiration as (screen: object) => Promise<void>)({ id: '1', appName: 'Shop' });
      await settle();
    }
    const modes = findElement(panel.current, (item) => 'onPick' in item);
    (modes?.onPick as (mode: string) => void)('Photo');
    await settle();
    answerMobbin({ image: image('slow'), inspiration: { appName: 'Shop', mobbinUrl: 'https://mobbin.com/1' } });
    answerScreenshot({ image: image('slow') });
    await settle();
    const attached = findElement(panel.current, (item) => 'onComplaintChange' in item)?.attached;
    expect((attached as { base64: string }).base64).toBe('photo');
    const messages = findElement(panel.current, (item) => 'messages' in item)?.messages;
    expect(JSON.stringify(messages)).not.toMatch(/attached/i);
    panel.unmount();
  });

  it('keeps images on the latest messages only and still sends all the text', async () => {
    const seeded = Array.from({ length: 6 }, (_, index) => ({
      id: index + 1,
      role: 'user' as const,
      text: `request ${index + 1}`,
      imageUri: 'data:image/png;base64,aGk=',
    }));
    const { panel, ask } = openPanel({ chat: { messages: seeded, versions: [], history: [] } });
    await ask('make it bold');
    const shown = findElement(panel.current, (item) => 'messages' in item)?.messages as typeof seeded;
    expect(shown.filter((message) => message.imageUri).map((message) => message.id)).toEqual([4, 5, 6]);
    expect(histories[0].map((entry) => entry.text)).toEqual(seeded.map((message) => message.text));
    panel.unmount();
  });

  it.each([
    { held: 50, first: 'message 1' },
    { held: 53, first: 'message 4' },
  ])('sends the last 50 messages, the most the server takes, out of $held', async ({ held, first }) => {
    const messages = Array.from({ length: held }, (_, index) => ({
      id: index + 1,
      role: 'user' as const,
      text: `message ${index + 1}`,
    }));
    const { panel, ask } = openPanel({ chat: { messages, versions: [], history: [] } });
    await ask('make it bold');
    expect(histories[0]).toHaveLength(50);
    expect(histories[0][0].text).toBe(first);
    expect(histories[0].at(-1)?.text).toBe(`message ${held}`);
    panel.unmount();
  });

  it('fits the pill above the Android keyboard', async () => {
    const realPlatform = reactNativeStub.Platform.OS;
    reactNativeStub.Platform.OS = 'android';
    const { panel } = openPanel();
    const keyboardHeight = 300;
    emitKeyboard('keyboardDidShow', keyboardHeight);
    await settle();
    const pill = findElement(panel.current, (item) => 'contentMaxHeight' in item);
    const expected = pillContentMaxHeight({ windowHeight: 844, topInset: 32, keyboardHeight, versionsActive: false, fontScale: 1 });
    reactNativeStub.Platform.OS = realPlatform;
    panel.unmount();
    expect(pill?.contentMaxHeight).toBe(expected);
    expect(pill?.anchorStyle).toEqual({ bottom: keyboardHeight + 8 });
  });

  it('closes the open tool and then the panel with the back button', async () => {
    const onDismiss = mock(() => {});
    const { panel, press } = openPanel({ onDismiss });
    press('More');
    await settle();
    expect(pressBack()).toBe(true);
    await settle();
    expect(findElement(panel.current, (item) => 'activeTool' in item)?.activeTool).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(pressBack()).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    panel.unmount();
    expect(pressBack()).toBe(false);
  });

  it('discards the versions showing with the back button and keeps the component selected', async () => {
    const onDismiss = mock(() => {});
    const { panel, ask } = openPanel({ onDismiss });
    await ask('make it bold');
    answerPoll({ versions: [version], dropped: 0, done: true });
    await settle();
    expect(pressBack()).toBe(true);
    await settle();
    expect(getCurrentImpl(meta.id)).toBe(original);
    expect(onDismiss).not.toHaveBeenCalled();
    panel.unmount();
  });

  it('leaves the back button to the app while the menu is hidden', async () => {
    const { panel } = openPanel();
    dispatchMenu({ type: 'hide', side: 'right', bubbleY: 0, from: 'pill' });
    await settle();
    const taken = pressBack();
    resetMenuState();
    panel.unmount();
    expect(taken).toBe(false);
  });

  it('limits the pill content to the window it is in', () => {
    const { panel } = openPanel();
    const topInset = 52;
    const expected = pillContentMaxHeight({
      windowHeight: 844,
      topInset,
      keyboardHeight: 0,
      versionsActive: false,
      fontScale: 1,
    });
    expect(findElement(panel.current, (item) => 'contentMaxHeight' in item)?.contentMaxHeight).toBe(expected);
    panel.unmount();
  });

  it('moves the pill up for the taller version strip of large text', async () => {
    const [height, fontScale] = [667, 3.1];
    setWindow({ height, fontScale });
    const onChromeChange = mock((_chrome: { height: number }) => {});
    const { panel, ask } = openPanel({ onChromeChange });
    await ask('make it bold');
    answerPoll({ versions: [version], dropped: 0, done: true });
    await settle();
    const pill = findElement(panel.current, (item) => 'contentMaxHeight' in item);
    panel.unmount();
    setWindow();
    const layout = { keyboardHeight: 0, versionsActive: true, fontScale };
    expect(pill?.anchorStyle).toEqual({ bottom: pillBottomOffset(0, true, fontScale) });
    expect(pill?.contentMaxHeight).toBe(pillContentMaxHeight({ windowHeight: height, topInset: 52, ...layout }));
    expect(onChromeChange.mock.lastCall?.[0].height).toBe(chromeCoverHeight(true, 0, true, fontScale));
  });
});

describe('RedesignPanel delete', () => {
  const usage = 'app/index.tsx:10:abc';
  const row = { x: 0, y: 200, width: 100, height: 100 };

  async function openDelete(overrides: Partial<PanelProps>) {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).endsWith('/delete')) return Response.json({ ready: true, warm: 4, total: 4 });
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ file: 'app/index.tsx', diff: '' });
    }) as typeof fetch;
    const props = { meta, frame: { left: 0, top: 0, width: 100, height: 100 }, serverUrl: SERVER, metroOrigin: null, onServerUrlChange: () => {}, prepareVersion: async () => redesigned, onDismiss: () => {}, onVersionsShowingChange: () => {}, onVersionShown: () => {}, ...overrides };
    const panel = renderHook(() => RedesignPanel(props));
    panel.rerender(() => RedesignPanel({ ...props, deleteSignal: 1 }));
    await settle();
    const ghosts: unknown[] = [];
    findElement(panel.current, (item) => {
      const keys = Object.keys(item);
      if (keys.length === 1 && keys[0] === 'frame') ghosts.push(item.frame);
      return false;
    });
    const keep = async () => {
      (findElement(panel.current, (item) => 'onUndo' in item && 'onKeep' in item)?.onKeep as () => void)();
      await settle();
    };
    return { panel, ghosts, keep, bodies };
  }

  it('sends the tapped usage and marks what goes with it', async () => {
    const { panel, ghosts, keep, bodies } = await openDelete({ usage, otherFrames: [{ ...row, usage }, { ...row, y: 400, usage: 'app/index.tsx:90:abc' }] });
    expect(ghosts).toEqual([{ left: 0, top: 0, width: 100, height: 100 }, { left: 0, top: 200, width: 100, height: 100 }]);
    await keep();
    expect(bodies).toEqual([{ relativeFile: meta.relativeFile, name: meta.name, usage }]);
    panel.unmount();
  });

  it('says the component is gone only once the delete is kept', async () => {
    const onDeleted = mock(() => {});
    const { panel, keep } = await openDelete({ onDeleted });
    expect(onDeleted).not.toHaveBeenCalled();
    await keep();
    expect(onDeleted).toHaveBeenCalledTimes(1);
    panel.unmount();
  });

  it('does not say the component is gone when the delete fails', async () => {
    const onDeleted = mock(() => {});
    const { panel, keep } = await openDelete({ onDeleted });
    globalThis.fetch = (async () => Response.json({ error: 'No usage found' }, { status: 422 })) as unknown as typeof fetch;
    await keep();
    expect(onDeleted).not.toHaveBeenCalled();
    panel.unmount();
  });

  it('sends no usage when the overlay does not know it', async () => {
    const { panel, ghosts, keep, bodies } = await openDelete({ otherFrames: [row] });
    expect(ghosts).toHaveLength(1);
    await keep();
    expect(bodies).toEqual([{ relativeFile: meta.relativeFile, name: meta.name }]);
    panel.unmount();
  });
});
