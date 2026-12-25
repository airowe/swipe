import { describe, expect, it, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import type { MobbinPlatform, MobbinSearchScreen } from './mobbinClient';

mock.module('react-native', () => reactNativeStub);
const { MobbinSearch } = await import('./MobbinSearch');

type Search = { query: string; platform: MobbinPlatform; answer: (screens: MobbinSearchScreen[]) => void };

function screenFor(platform: MobbinPlatform): MobbinSearchScreen {
  return { id: platform, appName: `${platform} app`, mobbinUrl: `https://mobbin.com/screens/${platform}` };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 2));
}

async function openSearch(query: string) {
  const searches: Search[] = [];
  const panel = renderHook(() =>
    MobbinSearch({
      onSearch: (text, platform) =>
        new Promise((answer) => searches.push({ query: text, platform, answer })),
      onChoose: () => new Promise(() => {}),
    }),
  );
  const find = (testID: string) => findElement(panel.current, (item) => item.testID === testID);
  const type = async (text: string) => {
    (find('mobbin-query')?.onChangeText as (value: string) => void)(text);
    await settle();
  };
  const press = async (testID: string) => {
    const button = find(testID);
    if (!button?.disabled) (button?.onPress as () => void)();
    await settle();
  };
  const answer = async (index: number) => {
    searches[index].answer([screenFor(searches[index].platform)]);
    await settle();
  };
  const shown = () => (['ios', 'web'] as const).filter((platform) => find(`mobbin-result-${platform}`) !== null);
  await type(query);
  return { searches, find, type, press, answer, shown };
}

describe('MobbinSearch platform switch', () => {
  it('replaces the results with the same search on the other platform', async () => {
    const { searches, press, answer, shown } = await openSearch('checkout');
    await press('mobbin-search');
    await answer(0);
    expect(shown()).toEqual(['ios']);
    await press('mobbin-platform-web');
    expect(shown()).toEqual([]);
    expect(searches.map(({ query, platform }) => ({ query, platform }))).toEqual([
      { query: 'checkout', platform: 'ios' },
      { query: 'checkout', platform: 'web' },
    ]);
    await answer(1);
    expect(shown()).toEqual(['web']);
  });

  it.each([
    { name: 'before', order: [0, 1], afterFirst: [] },
    { name: 'after', order: [1, 0], afterFirst: ['web'] },
  ])('ignores the old platform when it answers $name the new one', async ({ order, afterFirst }) => {
    const { find, press, answer, shown } = await openSearch('checkout');
    await press('mobbin-search');
    await press('mobbin-platform-web');
    await answer(order[0]);
    expect<string[]>(shown()).toEqual([...afterFirst]);
    await answer(order[1]);
    expect(shown()).toEqual(['web']);
    expect(find('mobbin-query')?.editable).toBe(true);
  });

  it('does not search on a switch before the first search', async () => {
    const { searches, press } = await openSearch('checkout');
    await press('mobbin-platform-web');
    expect(searches).toEqual([]);
    await press('mobbin-search');
    expect(searches.map(({ platform }) => platform)).toEqual(['web']);
  });

  it('only clears the results when the search box was emptied', async () => {
    const { searches, type, press, answer, shown } = await openSearch('checkout');
    await press('mobbin-search');
    await answer(0);
    await type('');
    await press('mobbin-platform-web');
    expect(shown()).toEqual([]);
    expect(searches).toHaveLength(1);
  });

  it('keeps the results and platform while a chosen screen is loading', async () => {
    const { searches, find, press, answer, shown } = await openSearch('checkout');
    await press('mobbin-search');
    await answer(0);
    await press('mobbin-result-ios');
    await press('mobbin-platform-web');
    expect(shown()).toEqual(['ios']);
    expect(find('mobbin-platform-ios')?.accessibilityState).toEqual({ selected: true });
    expect(searches).toHaveLength(1);
  });
});
