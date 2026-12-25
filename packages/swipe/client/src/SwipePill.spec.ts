import { describe, expect, it, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { PillContent } = await import('./SwipePill');
const { ChatLog } = await import('./ChatLog');
const { LuceSearch } = await import('./LuceSearch');
const { MobbinSearch } = await import('./MobbinSearch');
const { OpenUiSearch } = await import('./OpenUiSearch');
const { ReusablesSearch } = await import('./ReusablesSearch');

const MAX = 275;
const drag = { onMoveShouldSetResponder: () => true };

function openContent(children: unknown) {
  const content = renderHook(() =>
    PillContent({ maxHeight: MAX, backgroundPanHandlers: drag, children: children as never }),
  );
  const scroller = () => findElement(content.current, (item) => item.testID === 'pill-content');
  const draggable = () => findElement(content.current, (item) => 'onMoveShouldSetResponder' in item) !== null;
  return { content, scroller, draggable };
}

describe('PillContent', () => {
  it('takes no space while no tool is open', () => {
    expect(openContent([null, false, null]).content.current).toBeNull();
  });

  it.each([
    { height: MAX, scrolls: false },
    { height: MAX + 1, scrolls: true },
  ])('scrolls only content taller than the limit and drags the pill otherwise: $height', async ({ height, scrolls }) => {
    const { scroller, draggable } = openContent(['form']);
    expect(Object.assign({}, ...(scroller()?.style as object[]))).toMatchObject({ maxHeight: MAX });
    (scroller()?.onContentSizeChange as (width: number, height: number) => void)(300, height);
    await Promise.resolve();
    expect(scroller()?.scrollEnabled).toBe(scrolls);
    expect(draggable()).toBe(!scrolls);
  });
});

describe('lists inside the scrolling pill content', () => {
  const entry = { id: '1', name: 'Card', title: 'Card', description: '', appName: 'Shop', kind: 'component', tags: [] };
  const search = { onSearch: async () => [entry] as never, onChoose: async () => {} };
  const message = { id: 1, role: 'user' as const, text: 'make it bold' };

  it.each([
    { list: 'chat-log', open: () => ChatLog({ messages: [message] }) },
    { list: 'luce-results', open: () => LuceSearch(search) },
    { list: 'mobbin-results', open: () => MobbinSearch(search) },
    { list: 'openui-results', open: () => OpenUiSearch(search) },
    { list: 'reusables-results', open: () => ReusablesSearch(search) },
  ])('keeps $list scrolling by itself on Android', async ({ list, open }) => {
    const hook = renderHook<unknown>(open);
    const find = (matches: Parameters<typeof findElement>[1]) => findElement(hook.current, matches);
    (find((item) => 'onChangeText' in item)?.onChangeText as ((text: string) => void) | undefined)?.('card');
    await Promise.resolve();
    (find((item) => 'onSubmitEditing' in item)?.onSubmitEditing as (() => void) | undefined)?.();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const found = find((item) => item.testID === list);
    expect(found).not.toBeNull();
    expect(found?.nestedScrollEnabled).toBe(true);
  });
});
