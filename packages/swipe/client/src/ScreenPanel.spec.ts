import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { emitKeyboard, pressBack, reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import { screenFormMaxHeight } from './redesignPanelLayout';
import { SCREEN_OPENUI_TOGGLE } from './screenForm';

mock.module('react-native', () => reactNativeStub);
const { ScreenPanel } = await import('./ScreenPanel');

const WINDOW_HEIGHT = 844;
const KEYBOARD = 336;
const realFetch = globalThis.fetch;

function openForm(onDismiss: () => void = () => {}) {
  const panel = renderHook(() =>
    ScreenPanel({
      layoutMeta: null,
      serverUrl: 'http://127.0.0.1:9',
      metroOrigin: null,
      kept: null,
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
  globalThis.fetch = realFetch;
});

describe('New screen form height', () => {
  it('stays inside the window and above the keyboard', async () => {
    const { panel, maxHeight } = openForm();
    expect(maxHeight()).toBe(screenFormMaxHeight(WINDOW_HEIGHT, 0));
    emitKeyboard('keyboardWillShow', KEYBOARD);
    await Promise.resolve();
    expect(maxHeight()).toBe(screenFormMaxHeight(WINDOW_HEIGHT, KEYBOARD));
    panel.unmount();
  });

  it.each([
    { taller: 0, scrolls: false },
    { taller: 1, scrolls: true },
  ])('scrolls only when the content is taller than the limit: $taller', async ({ taller, scrolls }) => {
    const { panel, scroller } = openForm();
    const height = screenFormMaxHeight(WINDOW_HEIGHT, 0) + taller;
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
