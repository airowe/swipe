import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { emitKeyboard, pressBack, reactNativeStub, setWindow } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import { bottomPanelMaxHeight, screenFormMaxHeight } from './redesignPanelLayout';
import { SCREEN_OPENUI_TOGGLE } from './screenForm';

mock.module('react-native', () => reactNativeStub);
const { ScreenPanel } = await import('./ScreenPanel');

const WINDOW_HEIGHT = 844;
const KEYBOARD = 336;
const realFetch = globalThis.fetch;

type Kept = Parameters<typeof ScreenPanel>[0]['kept'];

function openForm(onDismiss: () => void = () => {}, kept: Kept = null) {
  const panel = renderHook(() =>
    ScreenPanel({
      layoutMeta: null,
      serverUrl: 'http://127.0.0.1:9',
      metroOrigin: null,
      kept,
      onDismiss,
    }),
  );
  const find = (testID: string, tree: unknown = panel.current) =>
    findElement(tree, (item) => item.testID === testID);
  const scroller = () => find('screen-form-content');
  const maxHeight = () => Object.assign({}, ...[scroller()?.style].flat()).maxHeight as unknown;
  return { panel, find, scroller, maxHeight };
}

beforeEach(() => {
  globalThis.fetch = (async () => Response.json({ ready: true, warm: 4, total: 4 })) as unknown as typeof fetch;
});

afterEach(() => {
  setWindow();
  globalThis.fetch = realFetch;
});

describe('New screen form height', () => {
  it('stays inside the window and above the keyboard', async () => {
    const { panel, maxHeight } = openForm();
    expect(maxHeight()).toBe(screenFormMaxHeight(WINDOW_HEIGHT, 0, 1));
    emitKeyboard('keyboardWillShow', KEYBOARD);
    await Promise.resolve();
    expect(maxHeight()).toBe(screenFormMaxHeight(WINDOW_HEIGHT, KEYBOARD, 1));
    panel.unmount();
  });

  it.each([
    { taller: 0, scrolls: false },
    { taller: 1, scrolls: true },
  ])('scrolls only when the content is taller than the limit: $taller', async ({ taller, scrolls }) => {
    const { panel, scroller } = openForm();
    const height = screenFormMaxHeight(WINDOW_HEIGHT, 0, 1) + taller;
    (scroller()?.onContentSizeChange as (width: number, height: number) => void)(300, height);
    await Promise.resolve();
    expect(scroller()?.scrollEnabled).toBe(scrolls);
    panel.unmount();
  });

  it('sends on the first tap with the keyboard up and keeps Cancel out of the scrolling part', () => {
    const { panel, find, scroller } = openForm();
    const content = scroller();
    expect(content?.keyboardShouldPersistTaps).toBe('handled');
    expect(find('screen-send', content?.children)).not.toBeNull();
    expect(find('screen-cancel', content?.children)).toBeNull();
    expect(find('screen-cancel')).not.toBeNull();
    panel.unmount();
  });
});

describe('New screen and the back button', () => {
  it('closes the open list and then the form', async () => {
    const onDismiss = mock(() => {});
    const { panel, find } = openForm(onDismiss);
    const browsing = () => findElement(panel.current, (item) => 'onChoose' in item);
    (find(SCREEN_OPENUI_TOGGLE.testID)?.onPress as () => void)();
    await Promise.resolve();
    expect(browsing()).not.toBeNull();
    expect(pressBack()).toBe(true);
    await Promise.resolve();
    expect(browsing()).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(pressBack()).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    panel.unmount();
  });
});

describe('New screen at large text sizes', () => {
  const SMALL_PHONE = { height: 667, fontScale: 3.1 };
  const TOP_INSET = 52;
  const styleOf = (props: Record<string, unknown> | null) =>
    Object.assign({}, ...[props?.style].flat()) as Record<string, unknown>;

  it('keeps the form above the keyboard of a small phone', async () => {
    setWindow(SMALL_PHONE);
    const { panel, find, maxHeight } = openForm();
    emitKeyboard('keyboardWillShow', 260);
    await Promise.resolve();
    expect(maxHeight()).toBe(screenFormMaxHeight(SMALL_PHONE.height, 260, SMALL_PHONE.fontScale));
    (find('screen-options')?.onPress as () => void)();
    await Promise.resolve();
    expect(find('screen-note')?.numberOfLines).toBe(7);
    panel.unmount();
  });

  it('keeps a kept screen and its diff on a small phone, with the buttons outside the text that scrolls', async () => {
    setWindow(SMALL_PHONE);
    const kept = { route: 'promo', layoutMeta: null, result: { file: 'app/promo.tsx', diff: '' } } as unknown as Kept;
    const { panel, find } = openForm(undefined, kept);
    (find('screen-view-diff')?.onPress as () => void)();
    await Promise.resolve();
    expect(styleOf(find('screen-panel')).maxHeight).toBe(bottomPanelMaxHeight(SMALL_PHONE.height, TOP_INSET));
    expect(styleOf(find('screen-diff')).flexShrink).toBe(1);
    expect(styleOf(find('screen-kept')).flexShrink).toBe(1);
    const text = find('screen-kept-text');
    expect(styleOf(text).flexGrow).toBe(0);
    expect(findElement(text?.children, ({ children }) => [children].flat().includes('app/promo.tsx'))).not.toBeNull();
    expect(findElement(text, (item) => item.testID === 'screen-close')).toBeNull();
    panel.unmount();
  });
});
