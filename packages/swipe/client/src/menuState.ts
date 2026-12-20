import { useEffect, useState } from 'react';
export type Dock = 'top' | 'bottom';
export type Side = 'left' | 'right';
export type MenuMode = 'pill' | 'bubble' | 'hidden';
export type HiddenFrom = 'pill' | 'bubble';

export type MenuState = {
  dock: Dock;
  mode: MenuMode;
  side: Side;
  bubbleY: number | null;
  hiddenFrom: HiddenFrom;
};

export const initialMenuState: MenuState = {
  dock: 'bottom',
  mode: 'pill',
  side: 'right',
  bubbleY: null,
  hiddenFrom: 'bubble',
};

export type MenuAction =
  | { type: 'setDock'; dock: Dock }
  | { type: 'collapse'; side: Side; bubbleY: number }
  | { type: 'expand' }
  | { type: 'hide'; side: Side; bubbleY: number; from: HiddenFrom }
  | { type: 'restore' }
  | { type: 'moveBubble'; side: Side; bubbleY: number };

export function menuReducer(state: MenuState, action: MenuAction): MenuState {
  switch (action.type) {
    case 'setDock':
      return state.dock === action.dock ? state : { ...state, dock: action.dock };
    case 'collapse':
      if (state.mode === 'bubble' && state.side === action.side && state.bubbleY === action.bubbleY) {
        return state;
      }
      return { ...state, mode: 'bubble', side: action.side, bubbleY: action.bubbleY };
    case 'expand':
      return state.mode === 'pill' ? state : { ...state, mode: 'pill' };
    case 'hide':
      return {
        ...state,
        mode: 'hidden',
        side: action.side,
        bubbleY: action.bubbleY,
        hiddenFrom: action.from,
      };
    case 'restore':
      if (state.mode !== 'hidden') return state;
      return {
        ...state,
        mode: state.hiddenFrom === 'pill' ? 'pill' : 'bubble',
        hiddenFrom: 'bubble',
      };
    case 'moveBubble':
      if (state.side === action.side && state.bubbleY === action.bubbleY) return state;
      return { ...state, side: action.side, bubbleY: action.bubbleY };
  }
}

let currentState: MenuState = initialMenuState;
const listeners = new Set<() => void>();

export function getMenuState(): MenuState {
  return currentState;
}

export function subscribeMenu(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function dispatchMenu(action: MenuAction): void {
  const next = menuReducer(currentState, action);
  if (next === currentState) return;
  currentState = next;
  for (const listener of listeners) listener();
}

export function resetMenuState(): void {
  currentState = initialMenuState;
  for (const listener of listeners) listener();
}

export function useMenuState(): MenuState {
  const [state, setState] = useState(getMenuState);
  useEffect(() => {
    setState(getMenuState());
    return subscribeMenu(() => setState(getMenuState()));
  }, []);
  return state;
}

export type Insets = { top: number; bottom: number };

export type ChromeInfo = {
  dock: Dock;
  visible: boolean;
  height: number;
  keyboardHeight: number;
};

export const DRAG_SLOP = 8;
export const COLLAPSE_DISTANCE = 48;
export const COLLAPSE_VELOCITY = 0.15;
export const HIDE_VELOCITY = 0.5;
export const BUBBLE_HIDE_VELOCITY = 0.3;
export const DOCK_PROJECTION_MS = 120;
const HIDE_WIDTH_FRACTION = 0.45;

export type SwipeIntent = { kind: 'none' | 'collapse' | 'hide'; side: Side };

export function resolveHorizontalSwipe(input: {
  dx: number;
  vx: number;
  width: number;
}): SwipeIntent {
  const { dx, vx, width } = input;
  const sign = dx < 0 ? -1 : dx > 0 ? 1 : vx < 0 ? -1 : 1;
  const side: Side = sign < 0 ? 'left' : 'right';
  const distance = Math.abs(dx);
  const speed = vx * sign;
  if (distance >= width * HIDE_WIDTH_FRACTION || (speed >= HIDE_VELOCITY && distance >= COLLAPSE_DISTANCE / 2)) {
    return { kind: 'hide', side };
  }
  if (distance >= COLLAPSE_DISTANCE || (speed >= COLLAPSE_VELOCITY && distance >= COLLAPSE_DISTANCE / 2)) {
    return { kind: 'collapse', side };
  }
  return { kind: 'none', side };
}

export function resolveDock(input: {
  releaseTop: number;
  velocityY: number;
  topDockTop: number;
  bottomDockTop: number;
}): Dock {
  const { releaseTop, velocityY, topDockTop, bottomDockTop } = input;
  const projected = releaseTop + velocityY * DOCK_PROJECTION_MS;
  return Math.abs(projected - topDockTop) < Math.abs(projected - bottomDockTop) ? 'top' : 'bottom';
}

export function clampBubbleY(
  centerY: number,
  height: number,
  insets: Insets,
  bubbleSize: number,
): number {
  const min = insets.top + bubbleSize / 2;
  const max = Math.max(min, height - insets.bottom - bubbleSize / 2);
  return Math.min(Math.max(centerY, min), max);
}

export function resolveBubbleRelease(input: {
  x: number;
  y: number;
  vx: number;
  width: number;
  height: number;
  insets: Insets;
  bubbleSize: number;
}): { side: Side; y: number; hide: boolean } {
  const { x, y, vx, width, height, insets, bubbleSize } = input;
  const yClamped = clampBubbleY(y, height, insets, bubbleSize);
  if (Math.abs(vx) >= BUBBLE_HIDE_VELOCITY) {
    return { side: vx < 0 ? 'left' : 'right', y: yClamped, hide: true };
  }
  const side: Side = x < width / 2 ? 'left' : 'right';
  return { side, y: yClamped, hide: false };
}

export function panelDirection(dock: Dock): 'up' | 'down' {
  return dock === 'top' ? 'down' : 'up';
}

export function pillContentOrder(dock: Dock): ['content', 'toolbar'] | ['toolbar', 'content'] {
  return dock === 'top' ? ['toolbar', 'content'] : ['content', 'toolbar'];
}

export function stripAnchor(dock: Dock): 'top' | 'bottom' {
  return dock === 'top' ? 'top' : 'bottom';
}

export function pillTopForDock(input: {
  dock: Dock;
  windowHeight: number;
  pillHeight: number;
  bottomPillBottom: number;
  topInset: number;
}): number {
  const { dock, windowHeight, pillHeight, bottomPillBottom, topInset } = input;
  return dock === 'top' ? topInset : windowHeight - bottomPillBottom - pillHeight;
}

export function bubbleBasePosition(input: {
  side: Side;
  y: number;
  windowWidth: number;
  bubbleSize: number;
  edgeInset: number;
}): { left: number; top: number } {
  const { side, y, windowWidth, bubbleSize, edgeInset } = input;
  const left = side === 'left' ? edgeInset : windowWidth - edgeInset - bubbleSize;
  return { left, top: y - bubbleSize / 2 };
}

export type PillTouchStart = 'control' | 'strip' | 'handle' | 'background';
export type DragAxis = 'horizontal' | 'vertical';

export type PillGesture = {
  owner: 'control' | 'strip' | 'none' | 'pill';
  axis: DragAxis | null;
};

export function arbitratePillGesture(input: {
  start: PillTouchStart;
  dx: number;
  dy: number;
  locked?: DragAxis | null;
  slop?: number;
}): PillGesture {
  const { start, dx, dy, locked = null, slop = DRAG_SLOP } = input;
  if (start === 'control') return { owner: 'control', axis: null };
  if (start === 'strip') return { owner: 'strip', axis: null };
  if (locked) return { owner: 'pill', axis: locked };
  if (Math.hypot(dx, dy) <= slop) {
    return start === 'handle' ? { owner: 'pill', axis: null } : { owner: 'none', axis: null };
  }
  return { owner: 'pill', axis: Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical' };
}

export function scrollBoundsForChrome(input: {
  windowHeight: number;
  dock: Dock;
  chromeHeight: number;
  keyboardHeight: number;
  visible: boolean;
  topInset: number;
  bottomInset: number;
}): { visibleTop: number; visibleBottom: number } {
  const { windowHeight, dock, chromeHeight, keyboardHeight, visible, topInset, bottomInset } = input;
  const height = visible ? chromeHeight : 0;
  if (dock === 'top') {
    return { visibleTop: topInset + height + 16, visibleBottom: windowHeight - bottomInset };
  }
  const keyboardOffset = keyboardHeight > 0 ? keyboardHeight + 8 : 0;
  return { visibleTop: topInset, visibleBottom: windowHeight - keyboardOffset - height - 16 };
}
