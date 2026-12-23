import { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder, type PanResponderInstance } from 'react-native';
import { menuInsets, topSafeInset } from './menuHooks';
import { BUBBLE_SIZE } from './MenuBubble';
import {
  arbitratePillGesture,
  clampBubbleY,
  dispatchMenu,
  pillTopForDock,
  resolveDock,
  resolveHorizontalSwipe,
  type Dock,
  type DragAxis,
  type MenuState,
} from './menuState';

const FALLBACK_PILL_HEIGHT = 64;

type DragTrack = { axis: DragAxis | null; peakVx: number; peakVy: number };

type PillDragInput = {
  menu: MenuState;
  reduceMotion: boolean;
  pillHeight: number;
  pillBottom: number;
};

export type PillDrag = {
  pillX: Animated.Value;
  pillY: Animated.Value;
  pillPan: PanResponderInstance;
  handlePan: PanResponderInstance;
  moveDock: (dock: Dock) => void;
  collapseMenu: () => void;
  hideMenu: () => void;
};

// Dragging the pill: vertically it re-docks to the top or bottom, horizontally it
// collapses to a bubble or hides. The background drags once a gesture picks an
// axis; the grab handle drags straight away.
export function usePillDrag({ menu, reduceMotion, pillHeight, pillBottom }: PillDragInput): PillDrag {
  const [pillX] = useState(() => new Animated.Value(0));
  const [pillY] = useState(() => new Animated.Value(0));
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const pillHeightRef = useRef(pillHeight);
  pillHeightRef.current = pillHeight;
  const pillBottomRef = useRef(pillBottom);
  pillBottomRef.current = pillBottom;
  const dragRef = useRef<DragTrack>({ axis: null, peakVx: 0, peakVy: 0 });

  const pillTopAt = useCallback(
    (dock: Dock) =>
      pillTopForDock({
        dock,
        windowHeight: Dimensions.get('window').height,
        pillHeight: pillHeightRef.current || FALLBACK_PILL_HEIGHT,
        bottomPillBottom: pillBottomRef.current,
        topInset: topSafeInset(),
      }),
    [],
  );

  const springPill = useCallback((value: Animated.Value, to: number) => {
    if (reduceMotionRef.current) {
      value.setValue(to);
      return;
    }
    Animated.spring(value, {
      toValue: to,
      stiffness: 320,
      damping: 30,
      mass: 1,
      useNativeDriver: false,
    }).start();
  }, []);

  const bubbleCenterY = useCallback(() => {
    const height = pillHeightRef.current || FALLBACK_PILL_HEIGHT;
    return clampBubbleY(
      pillTopAt(menuRef.current.dock) + height / 2,
      Dimensions.get('window').height,
      menuInsets(),
      BUBBLE_SIZE,
    );
  }, [pillTopAt]);

  const finishPillDrag = useCallback(
    (dx: number, dy: number, vx: number, vy: number) => {
      const axis = dragRef.current.axis;
      const releaseVx = Math.abs(vx) > Math.abs(dragRef.current.peakVx) ? vx : dragRef.current.peakVx;
      const releaseVy = Math.abs(vy) > Math.abs(dragRef.current.peakVy) ? vy : dragRef.current.peakVy;
      dragRef.current.axis = null;
      dragRef.current.peakVx = 0;
      dragRef.current.peakVy = 0;
      if (!axis) return;
      if (axis === 'vertical') {
        const current = menuRef.current;
        const currentTop = pillTopAt(current.dock) + dy;
        const nextDock = resolveDock({
          releaseTop: currentTop,
          velocityY: releaseVy,
          topDockTop: pillTopAt('top'),
          bottomDockTop: pillTopAt('bottom'),
        });
        if (nextDock !== current.dock) {
          const nextTop = pillTopAt(nextDock);
          if (reduceMotionRef.current) {
            pillY.setValue(0);
          } else {
            pillY.setValue(currentTop - nextTop);
          }
          dispatchMenu({ type: 'setDock', dock: nextDock });
          springPill(pillY, 0);
        } else {
          springPill(pillY, 0);
        }
        return;
      }
      const intent = resolveHorizontalSwipe({ dx, vx: releaseVx, width: Dimensions.get('window').width });
      if (intent.kind === 'none') {
        springPill(pillX, 0);
        return;
      }
      const centerY = bubbleCenterY();
      pillX.setValue(0);
      if (intent.kind === 'hide') {
        dispatchMenu({ type: 'hide', side: intent.side, bubbleY: centerY, from: 'pill' });
      } else {
        dispatchMenu({ type: 'collapse', side: intent.side, bubbleY: centerY });
      }
    },
    [bubbleCenterY, pillTopAt, springPill, pillX, pillY],
  );

  const collapseMenu = useCallback(() => {
    dispatchMenu({ type: 'collapse', side: menuRef.current.side, bubbleY: bubbleCenterY() });
  }, [bubbleCenterY]);

  const hideMenu = useCallback(() => {
    dispatchMenu({ type: 'hide', side: menuRef.current.side, bubbleY: bubbleCenterY(), from: 'pill' });
  }, [bubbleCenterY]);

  const createPan = useCallback(
    (start: 'background' | 'handle') =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => start === 'handle',
        onMoveShouldSetPanResponder: (_, gesture) =>
          start === 'handle' ||
          arbitratePillGesture({ start, dx: gesture.dx, dy: gesture.dy, locked: dragRef.current.axis }).owner ===
            'pill',
        onPanResponderGrant: () => {
          dragRef.current.axis = null;
          dragRef.current.peakVx = 0;
          dragRef.current.peakVy = 0;
        },
        onPanResponderMove: (_, gesture) => {
          if (!dragRef.current.axis) {
            const result = arbitratePillGesture({ start, dx: gesture.dx, dy: gesture.dy, locked: null });
            if (!result.axis) return;
            dragRef.current.axis = result.axis;
          }
          if (Math.abs(gesture.vx) > Math.abs(dragRef.current.peakVx)) {
            dragRef.current.peakVx = gesture.vx;
          }
          if (Math.abs(gesture.vy) > Math.abs(dragRef.current.peakVy)) {
            dragRef.current.peakVy = gesture.vy;
          }
          if (dragRef.current.axis === 'horizontal') pillX.setValue(gesture.dx);
          else pillY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_, gesture) => {
          finishPillDrag(gesture.dx, gesture.dy, gesture.vx, gesture.vy);
        },
        onPanResponderTerminate: () => {
          dragRef.current.axis = null;
          springPill(pillX, 0);
          springPill(pillY, 0);
        },
      }),
    [finishPillDrag, pillX, pillY, springPill],
  );
  const pillPan = useMemo(() => createPan('background'), [createPan]);
  const handlePan = useMemo(() => createPan('handle'), [createPan]);

  const moveDock = useCallback(
    (dock: Dock) => {
      const current = menuRef.current;
      if (current.dock === dock) return;
      const fromTop = pillTopAt(current.dock);
      const toTop = pillTopAt(dock);
      if (reduceMotionRef.current) {
        pillY.setValue(0);
      } else {
        pillY.setValue(fromTop - toTop);
      }
      dispatchMenu({ type: 'setDock', dock });
      springPill(pillY, 0);
    },
    [pillTopAt, springPill, pillY],
  );

  return { pillX, pillY, pillPan, handlePan, moveDock, collapseMenu, hideMenu };
}
