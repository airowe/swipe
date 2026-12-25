import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';
import type { FiberLike } from './fiberWalk';
import { createDragScroll, dragScrollTarget, scrollAdjustment, scrollIntoView } from './scrollIntoView';

mock.module('react-native', () => reactNativeStub);

describe('scrollAdjustment', () => {
  it.each([
    // frameTop, frameBottom, visibleTop, visibleBottom, expected delta
    [200, 400, 62, 785, 0],
    [62, 785, 62, 785, 0],
    [600, 840, 62, 785, 55],
    [600, 900, 62, 785, 115],
    [10, 100, 62, 785, -52],
    [10, 900, 62, 785, -52],
  ])(
    'frame %d..%d in %d..%d scrolls by %d',
    (frameTop, frameBottom, visibleTop, visibleBottom, expected) => {
      expect(scrollAdjustment({ frameTop, frameBottom, visibleTop, visibleBottom })).toBe(expected);
    },
  );
});

describe('dragScrollTarget', () => {
  it('moves the content with the finger', () => {
    expect(dragScrollTarget(100, 500, 500)).toBe(100);
    expect(dragScrollTarget(100, 500, 400)).toBe(200);
    expect(dragScrollTarget(100, 500, 550)).toBe(50);
  });

  it('never scrolls above the top of the content', () => {
    expect(dragScrollTarget(20, 500, 550)).toBe(0);
    expect(dragScrollTarget(0, 500, 600)).toBe(0);
  });
});

describe('a component inside a horizontal carousel', () => {
  const CARD = 1;
  const PAGE = 2;
  const PAGE_CONTENT = 3;
  const CARD_TOP = 900;
  type Measured = (x: number, y: number, width: number, height: number) => void;
  type Moves = Array<{ list: string; y: number; animated?: boolean }>;
  const realReduceMotion = reactNativeStub.AccessibilityInfo.isReduceMotionEnabled;
  const realUIManager = reactNativeStub.UIManager;

  beforeEach(() => {
    reactNativeStub.UIManager = {
      measureInWindow: (tag: number, done: Measured) =>
        tag === CARD ? done(0, CARD_TOP, 100, 50) : done(0, 0, 400, 800),
      measureLayout: (_tag: number, _content: number, _fail: () => void, done: Measured) =>
        done(0, CARD_TOP, 100, 50),
    };
  });
  afterEach(() => {
    reactNativeStub.UIManager = realUIManager;
    reactNativeStub.AccessibilityInfo.isReduceMotionEnabled = realReduceMotion;
  });

  function list(name: string, horizontal: boolean, moves: Moves) {
    return {
      props: { horizontal },
      scrollTo: ({ y, animated }: { y: number; animated?: boolean }) => moves.push({ list: name, y, animated }),
      getInnerViewNode: () => PAGE_CONTENT,
      getScrollableNode: () => PAGE,
    };
  }

  function cardIn(lists: unknown[]): FiberLike {
    const parents = lists.reduceRight<FiberLike | null>((parent, stateNode) => ({ stateNode, return: parent }), null);
    return {
      type: { __swipeMeta: { id: 'Card' } },
      child: { stateNode: { canonical: { nativeTag: CARD } } },
      return: parents,
    };
  }

  it('scrolls the page up to the component and leaves the carousel alone', async () => {
    const moves: Moves = [];
    const card = cardIn([list('carousel', true, moves), list('page', false, moves)]);
    expect(await scrollIntoView(card, { visibleTop: 50, visibleBottom: 600 })).toBe(true);
    expect(moves).toEqual([{ list: 'page', y: 350, animated: true }]);
  });

  it.each([
    { setting: 'on', reduceMotion: async () => true, animated: false },
    { setting: 'unknown', reduceMotion: () => Promise.reject(new Error('unavailable')), animated: true },
  ])('animates the scroll: $animated, with reduced motion $setting', async ({ reduceMotion, animated }) => {
    reactNativeStub.AccessibilityInfo.isReduceMotionEnabled = reduceMotion;
    const moves: Moves = [];
    expect(await scrollIntoView(cardIn([list('page', false, moves)]), { visibleTop: 50, visibleBottom: 600 })).toBe(true);
    expect(moves).toEqual([{ list: 'page', y: 350, animated }]);
  });

  it('drags the page, not the carousel', async () => {
    const moves: Moves = [];
    const card = cardIn([list('carousel', true, moves), list('page', false, moves)]);
    (await createDragScroll(card, 500))?.moveTo(400);
    expect(moves).toEqual([{ list: 'page', y: 100, animated: false }]);
  });

  it('scrolls nothing when only the carousel scrolls', async () => {
    const moves: Moves = [];
    const card = cardIn([list('carousel', true, moves)]);
    expect(await scrollIntoView(card, { visibleTop: 50, visibleBottom: 600 })).toBe(false);
    expect(await createDragScroll(card, 500)).toBeNull();
    expect(moves).toEqual([]);
  });
});
