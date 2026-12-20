import { describe, expect, it } from 'bun:test';
import {
  BUBBLE_HIDE_VELOCITY,
  COLLAPSE_DISTANCE,
  DRAG_SLOP,
  HIDE_VELOCITY,
  arbitratePillGesture,
  bubbleBasePosition,
  clampBubbleY,
  dispatchMenu,
  getMenuState,
  initialMenuState,
  menuReducer,
  panelDirection,
  pillContentOrder,
  pillTopForDock,
  resetMenuState,
  resolveBubbleRelease,
  resolveDock,
  resolveHorizontalSwipe,
  scrollBoundsForChrome,
  stripAnchor,
  subscribeMenu,
} from './menuState';

const INSETS = { top: 60, bottom: 24 };
const SIZE = 44;

describe('menuReducer', () => {
  it('starts docked at the bottom, expanded as a pill, on the right edge', () => {
    expect(initialMenuState).toEqual({
      dock: 'bottom',
      mode: 'pill',
      side: 'right',
      bubbleY: null,
      hiddenFrom: 'bubble',
    });
  });

  it('moves between docks', () => {
    const top = menuReducer(initialMenuState, { type: 'setDock', dock: 'top' });
    expect(top.dock).toBe('top');
    expect(top.mode).toBe('pill');
    expect(menuReducer(top, { type: 'setDock', dock: 'bottom' }).dock).toBe('bottom');
  });

  it('collapses to a bubble on the swiped side at the given height', () => {
    const state = menuReducer(initialMenuState, { type: 'collapse', side: 'left', bubbleY: 300 });
    expect(state).toEqual({
      dock: 'bottom',
      mode: 'bubble',
      side: 'left',
      bubbleY: 300,
      hiddenFrom: 'bubble',
    });
  });

  it('expands a bubble back to the pill at the last dock', () => {
    let state = menuReducer(initialMenuState, { type: 'setDock', dock: 'top' });
    state = menuReducer(state, { type: 'collapse', side: 'right', bubbleY: 120 });
    state = menuReducer(state, { type: 'expand' });
    expect(state.mode).toBe('pill');
    expect(state.dock).toBe('top');
  });

  it('hides from the pill and restores to the pill', () => {
    let state = menuReducer(initialMenuState, {
      type: 'hide',
      side: 'left',
      bubbleY: 400,
      from: 'pill',
    });
    expect(state.mode).toBe('hidden');
    expect(state.side).toBe('left');
    expect(state.bubbleY).toBe(400);
    expect(menuReducer(state, { type: 'restore' }).mode).toBe('pill');
  });

  it('hides from the bubble and restores to the bubble', () => {
    let state = menuReducer(initialMenuState, { type: 'collapse', side: 'right', bubbleY: 200 });
    state = menuReducer(state, { type: 'hide', side: 'right', bubbleY: 200, from: 'bubble' });
    expect(menuReducer(state, { type: 'restore' }).mode).toBe('bubble');
  });

  it('restores only from hidden and expands only from bubble', () => {
    expect(menuReducer(initialMenuState, { type: 'restore' })).toBe(initialMenuState);
    expect(menuReducer(initialMenuState, { type: 'expand' })).toBe(initialMenuState);
  });

  it('moves the bubble and keeps its mode', () => {
    let state = menuReducer(initialMenuState, { type: 'collapse', side: 'right', bubbleY: 200 });
    state = menuReducer(state, { type: 'moveBubble', side: 'left', bubbleY: 420 });
    expect(state.mode).toBe('bubble');
    expect(state.side).toBe('left');
    expect(state.bubbleY).toBe(420);
  });
});

describe('resolveDock', () => {
  const topDockTop = 60;
  const bottomDockTop = 700;

  const cases: Array<[number, number, 'top' | 'bottom']> = [
    [80, 0, 'top'],
    [120, 0, 'top'],
    [680, 0, 'bottom'],
    [600, 0, 'bottom'],
    [400, 0, 'bottom'],
  ];
  for (const [releaseTop, velocityY, expected] of cases) {
    it(`release at ${releaseTop} with velocity ${velocityY} docks ${expected}`, () => {
      expect(resolveDock({ releaseTop, velocityY, topDockTop, bottomDockTop })).toBe(expected);
    });
  }

  it('lets a fast upward flick reach the top from the middle', () => {
    expect(resolveDock({ releaseTop: 400, velocityY: -2.5, topDockTop, bottomDockTop })).toBe('top');
  });

  it('lets a fast downward flick reach the bottom from the middle', () => {
    expect(resolveDock({ releaseTop: 300, velocityY: 2.5, topDockTop, bottomDockTop })).toBe(
      'bottom',
    );
  });

  it('snaps to the nearest dock with no velocity', () => {
    expect(resolveDock({ releaseTop: 379, velocityY: 0, topDockTop, bottomDockTop })).toBe('top');
    expect(resolveDock({ releaseTop: 381, velocityY: 0, topDockTop, bottomDockTop })).toBe(
      'bottom',
    );
  });
});

describe('resolveHorizontalSwipe', () => {
  const width = 402;

  const cases: Array<[number, number, 'none' | 'collapse' | 'hide', 'left' | 'right']> = [
    [0, 0, 'none', 'right'],
    [20, 0.1, 'none', 'right'],
    [-20, -0.1, 'none', 'left'],
    [COLLAPSE_DISTANCE, 0, 'collapse', 'right'],
    [-COLLAPSE_DISTANCE, 0, 'collapse', 'left'],
    [30, 0.2, 'collapse', 'right'],
    [-30, -0.2, 'collapse', 'left'],
  ];
  for (const [dx, vx, kind, side] of cases) {
    it(`dx=${dx} vx=${vx} gives ${kind} on the ${side}`, () => {
      expect(resolveHorizontalSwipe({ dx, vx, width })).toEqual({ kind, side });
    });
  }

  it('collapses on a moderate swipe and hides on a long swipe or fast flick', () => {
    expect(resolveHorizontalSwipe({ dx: 80, vx: 0, width }).kind).toBe('collapse');
    expect(resolveHorizontalSwipe({ dx: 200, vx: 0, width }).kind).toBe('hide');
    expect(resolveHorizontalSwipe({ dx: -200, vx: 0, width })).toEqual({
      kind: 'hide',
      side: 'left',
    });
    expect(resolveHorizontalSwipe({ dx: 30, vx: HIDE_VELOCITY + 0.1, width }).kind).toBe('hide');
  });

  it('does not hide on a fast flick that barely moved', () => {
    expect(resolveHorizontalSwipe({ dx: 10, vx: 3, width }).kind).toBe('none');
  });
});

describe('resolveBubbleRelease', () => {
  it('snaps to the nearest side by position', () => {
    const left = resolveBubbleRelease({
      x: 100,
      y: 400,
      vx: 0,
      width: 402,
      height: 874,
      insets: INSETS,
      bubbleSize: SIZE,
    });
    expect(left).toEqual({ side: 'left', y: 400, hide: false });
    const right = resolveBubbleRelease({
      x: 320,
      y: 400,
      vx: 0,
      width: 402,
      height: 874,
      insets: INSETS,
      bubbleSize: SIZE,
    });
    expect(right).toEqual({ side: 'right', y: 400, hide: false });
  });

  it('hides on a fast flick and uses the flick direction for the side', () => {
    expect(
      resolveBubbleRelease({
        x: 300,
        y: 400,
        vx: -BUBBLE_HIDE_VELOCITY - 0.2,
        width: 402,
        height: 874,
        insets: INSETS,
        bubbleSize: SIZE,
      }),
    ).toEqual({ side: 'left', y: 400, hide: true });
    expect(
      resolveBubbleRelease({
        x: 100,
        y: 400,
        vx: BUBBLE_HIDE_VELOCITY + 0.2,
        width: 402,
        height: 874,
        insets: INSETS,
        bubbleSize: SIZE,
      }),
    ).toEqual({ side: 'right', y: 400, hide: true });
  });

  it('clamps the vertical position to the safe area', () => {
    const high = resolveBubbleRelease({
      x: 100,
      y: 10,
      vx: 0,
      width: 402,
      height: 874,
      insets: INSETS,
      bubbleSize: SIZE,
    });
    expect(high.y).toBe(INSETS.top + SIZE / 2);
    const low = resolveBubbleRelease({
      x: 100,
      y: 870,
      vx: 0,
      width: 402,
      height: 874,
      insets: INSETS,
      bubbleSize: SIZE,
    });
    expect(low.y).toBe(874 - INSETS.bottom - SIZE / 2);
  });
});

describe('clampBubbleY', () => {
  const cases: Array<[number, number]> = [
    [10, 82],
    [300, 300],
    [870, 828],
  ];
  for (const [input, expected] of cases) {
    it(`center ${input} clamps to ${expected}`, () => {
      expect(clampBubbleY(input, 874, INSETS, SIZE)).toBe(expected);
    });
  }
});

describe('dock layout helpers', () => {
  it('opens panels upward when docked at the bottom and downward at the top', () => {
    expect(panelDirection('bottom')).toBe('up');
    expect(panelDirection('top')).toBe('down');
  });

  it('orders content above the toolbar at the bottom and below it at the top', () => {
    expect(pillContentOrder('bottom')).toEqual(['content', 'toolbar']);
    expect(pillContentOrder('top')).toEqual(['toolbar', 'content']);
  });

  it('anchors the strip to the matching edge', () => {
    expect(stripAnchor('bottom')).toBe('bottom');
    expect(stripAnchor('top')).toBe('top');
  });

  it('places the pill at the safe top or above the bottom offset', () => {
    expect(
      pillTopForDock({ dock: 'top', windowHeight: 874, pillHeight: 64, bottomPillBottom: 92, topInset: 60 }),
    ).toBe(60);
    expect(
      pillTopForDock({
        dock: 'bottom',
        windowHeight: 874,
        pillHeight: 64,
        bottomPillBottom: 92,
        topInset: 60,
      }),
    ).toBe(718);
  });

  it('places the bubble at the edge inset for its side', () => {
    expect(
      bubbleBasePosition({ side: 'left', y: 300, windowWidth: 402, bubbleSize: 44, edgeInset: 8 }),
    ).toEqual({ left: 8, top: 278 });
    expect(
      bubbleBasePosition({ side: 'right', y: 300, windowWidth: 402, bubbleSize: 44, edgeInset: 8 }),
    ).toEqual({ left: 350, top: 278 });
  });
});

describe('arbitratePillGesture', () => {
  it('never steals a touch that starts on a control or the strip', () => {
    expect(arbitratePillGesture({ start: 'control', dx: 80, dy: 0 })).toEqual({
      owner: 'control',
      axis: null,
    });
    expect(arbitratePillGesture({ start: 'strip', dx: 80, dy: 0 })).toEqual({
      owner: 'strip',
      axis: null,
    });
  });

  it('leaves a background touch alone until it moves past the slop', () => {
    expect(
      arbitratePillGesture({ start: 'background', dx: DRAG_SLOP - 1, dy: 0 }),
    ).toEqual({ owner: 'none', axis: null });
    expect(
      arbitratePillGesture({ start: 'background', dx: DRAG_SLOP + 1, dy: 0 }),
    ).toEqual({ owner: 'pill', axis: 'horizontal' });
  });

  it('claims a handle touch at once but waits for the slop to pick an axis', () => {
    expect(arbitratePillGesture({ start: 'handle', dx: 2, dy: 2 })).toEqual({
      owner: 'pill',
      axis: null,
    });
    expect(arbitratePillGesture({ start: 'handle', dx: 2, dy: 20 })).toEqual({
      owner: 'pill',
      axis: 'vertical',
    });
  });

  it('locks the axis for the rest of the gesture', () => {
    expect(
      arbitratePillGesture({ start: 'background', dx: 2, dy: 90, locked: 'horizontal' }),
    ).toEqual({ owner: 'pill', axis: 'horizontal' });
    expect(
      arbitratePillGesture({ start: 'handle', dx: 90, dy: 2, locked: 'vertical' }),
    ).toEqual({ owner: 'pill', axis: 'vertical' });
  });

  it('picks the dominant axis at the slop crossing', () => {
    expect(arbitratePillGesture({ start: 'background', dx: 9, dy: 30 })).toEqual({
      owner: 'pill',
      axis: 'vertical',
    });
    expect(arbitratePillGesture({ start: 'background', dx: 30, dy: 9 })).toEqual({
      owner: 'pill',
      axis: 'horizontal',
    });
  });
});

describe('scrollBoundsForChrome', () => {
  it('keeps the top inset and subtracts bottom chrome', () => {
    expect(
      scrollBoundsForChrome({
        windowHeight: 874,
        dock: 'bottom',
        chromeHeight: 120,
        keyboardHeight: 0,
        visible: true,
        topInset: 60,
        bottomInset: 24,
      }),
    ).toEqual({ visibleTop: 60, visibleBottom: 738 });
  });

  it('subtracts the keyboard when it is up at the bottom dock', () => {
    expect(
      scrollBoundsForChrome({
        windowHeight: 874,
        dock: 'bottom',
        chromeHeight: 60,
        keyboardHeight: 300,
        visible: true,
        topInset: 60,
        bottomInset: 24,
      }),
    ).toEqual({ visibleTop: 60, visibleBottom: 490 });
  });

  it('pushes the top bound down for top chrome and ignores the keyboard', () => {
    expect(
      scrollBoundsForChrome({
        windowHeight: 874,
        dock: 'top',
        chromeHeight: 120,
        keyboardHeight: 300,
        visible: true,
        topInset: 60,
        bottomInset: 24,
      }),
    ).toEqual({ visibleTop: 196, visibleBottom: 850 });
  });

  it('uses no chrome height when the menu is hidden', () => {
    expect(
      scrollBoundsForChrome({
        windowHeight: 874,
        dock: 'top',
        chromeHeight: 120,
        keyboardHeight: 0,
        visible: false,
        topInset: 60,
        bottomInset: 24,
      }),
    ).toEqual({ visibleTop: 76, visibleBottom: 850 });
  });
});

describe('menu store', () => {
  it('keeps state in the module and notifies subscribers', () => {
    resetMenuState();
    let calls = 0;
    const unsubscribe = subscribeMenu(() => {
      calls += 1;
    });
    dispatchMenu({ type: 'setDock', dock: 'top' });
    expect(getMenuState().dock).toBe('top');
    expect(calls).toBe(1);
    dispatchMenu({ type: 'setDock', dock: 'top' });
    expect(calls).toBe(1);
    unsubscribe();
    dispatchMenu({ type: 'collapse', side: 'left', bubbleY: 100 });
    expect(getMenuState().mode).toBe('bubble');
    expect(calls).toBe(1);
    resetMenuState();
    expect(getMenuState()).toEqual(initialMenuState);
  });
});
