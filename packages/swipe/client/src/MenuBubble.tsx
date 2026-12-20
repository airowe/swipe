import { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder, StyleSheet, View } from 'react-native';
import { BrandIcon } from './BrandIcon';
import { menuInsets, SAFE_EDGE, useReduceMotion } from './menuHooks';
import {
  bubbleBasePosition,
  clampBubbleY,
  dispatchMenu,
  resolveBubbleRelease,
  useMenuState,
  type Side,
} from './menuState';

type MenuBubbleProps = {
  hasSelection: boolean;
  onToggleOff: () => void;
};

export const BUBBLE_SIZE = 44;
const BUBBLE_RING = 2;
const TAB_WIDTH = 44;
const TAB_INWARD_DISTANCE = 24;
const DEFAULT_BOTTOM = 92;

function defaultBubbleY(height: number): number {
  return clampBubbleY(height - DEFAULT_BOTTOM - BUBBLE_SIZE / 2, height, menuInsets(), BUBBLE_SIZE);
}

export function MenuBubble({ hasSelection, onToggleOff }: MenuBubbleProps) {
  const menu = useMenuState();
  const reduceMotion = useReduceMotion();
  const [offset] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const hasSelectionRef = useRef(hasSelection);
  hasSelectionRef.current = hasSelection;
  const onToggleOffRef = useRef(onToggleOff);
  onToggleOffRef.current = onToggleOff;
  const movedRef = useRef(false);
  const peakVxRef = useRef(0);

  const { width, height } = Dimensions.get('window');
  const y = menu.bubbleY ?? defaultBubbleY(height);
  const base = bubbleBasePosition({
    side: menu.side,
    y,
    windowWidth: width,
    bubbleSize: BUBBLE_SIZE,
    edgeInset: SAFE_EDGE,
  });

  const springToOrigin = useCallback(() => {
    if (reduceMotionRef.current) {
      offset.setValue({ x: 0, y: 0 });
      return;
    }
    Animated.spring(offset, {
      toValue: { x: 0, y: 0 },
      stiffness: 320,
      damping: 30,
      mass: 1,
      useNativeDriver: false,
    }).start();
  }, [offset]);

  const handleTap = useCallback(() => {
    if (hasSelectionRef.current) dispatchMenu({ type: 'expand' });
    else onToggleOffRef.current();
  }, []);

  const bubblePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          movedRef.current = false;
          peakVxRef.current = 0;
        },
        onPanResponderMove: (_, gesture) => {
          if (Math.hypot(gesture.dx, gesture.dy) > 4) movedRef.current = true;
          if (Math.abs(gesture.vx) > Math.abs(peakVxRef.current)) peakVxRef.current = gesture.vx;
          offset.setValue({ x: gesture.dx, y: gesture.dy });
        },
        onPanResponderRelease: (_, gesture) => {
          if (!movedRef.current) {
            offset.setValue({ x: 0, y: 0 });
            handleTap();
            return;
          }
          const releaseVx =
            Math.abs(gesture.vx) > Math.abs(peakVxRef.current) ? gesture.vx : peakVxRef.current;
          const current = menuRef.current;
          const screen = Dimensions.get('window');
          const currentY = current.bubbleY ?? defaultBubbleY(screen.height);
          const currentBase = bubbleBasePosition({
            side: current.side,
            y: currentY,
            windowWidth: screen.width,
            bubbleSize: BUBBLE_SIZE,
            edgeInset: SAFE_EDGE,
          });
          const release = resolveBubbleRelease({
            x: currentBase.left + BUBBLE_SIZE / 2 + gesture.dx,
            y: currentBase.top + BUBBLE_SIZE / 2 + gesture.dy,
            vx: releaseVx,
            width: screen.width,
            height: screen.height,
            insets: menuInsets(),
            bubbleSize: BUBBLE_SIZE,
          });
          if (release.hide) {
            offset.setValue({ x: 0, y: 0 });
            dispatchMenu({ type: 'hide', side: release.side, bubbleY: release.y, from: 'bubble' });
            return;
          }
          const nextSide: Side = release.side;
          const nextBase = bubbleBasePosition({
            side: nextSide,
            y: release.y,
            windowWidth: screen.width,
            bubbleSize: BUBBLE_SIZE,
            edgeInset: SAFE_EDGE,
          });
          const visualLeft = currentBase.left + gesture.dx;
          const visualTop = currentBase.top + gesture.dy;
          if (reduceMotionRef.current) {
            offset.setValue({ x: 0, y: 0 });
          } else {
            offset.setValue({ x: visualLeft - nextBase.left, y: visualTop - nextBase.top });
          }
          dispatchMenu({ type: 'moveBubble', side: nextSide, bubbleY: release.y });
          springToOrigin();
        },
        onPanResponderTerminate: () => {
          springToOrigin();
        },
      }),
    [offset, handleTap, springToOrigin],
  );

  const restore = useCallback(() => {
    dispatchMenu({ type: 'restore' });
  }, []);
  const tabPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderRelease: (_, gesture) => {
          const side = menuRef.current.side;
          const inward = side === 'left' ? gesture.dx : -gesture.dx;
          if (inward > TAB_INWARD_DISTANCE || Math.hypot(gesture.dx, gesture.dy) <= 4) restore();
        },
      }),
    [restore],
  );

  if (menu.mode === 'hidden') {
    const tabTop = y - BUBBLE_SIZE / 2;
    const tabLeft = menu.side === 'left' ? 0 : width - TAB_WIDTH;
    return (
      <Animated.View
        testID="swipe-edge-tab"
        accessible
        accessibilityRole="button"
        accessibilityLabel="Show Swipe menu"
        onAccessibilityTap={restore}
        style={[
          styles.tabTarget,
          { left: tabLeft, top: tabTop, alignItems: menu.side === 'left' ? 'flex-start' : 'flex-end' },
        ]}
        {...tabPan.panHandlers}
      >
        <View style={styles.tabBar} />
      </Animated.View>
    );
  }
  if (menu.mode === 'pill' && hasSelection) return null;

  return (
    <Animated.View
      testID="swipe-bubble"
      accessible
      accessibilityRole="button"
      accessibilityLabel={hasSelection ? 'Expand Swipe menu' : 'Swipe on'}
      onAccessibilityTap={handleTap}
      style={[
        styles.bubble,
        {
          left: base.left,
          top: base.top,
          transform: [{ translateX: offset.x }, { translateY: offset.y }],
        },
      ]}
      {...bubblePan.panHandlers}
    >
      <BrandIcon size={BUBBLE_SIZE - BUBBLE_RING * 2} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: BUBBLE_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#111827',
    borderWidth: BUBBLE_RING,
    borderColor: '#FF5A1F',
    overflow: 'hidden',
    zIndex: 40,
  },
  tabTarget: {
    position: 'absolute',
    width: TAB_WIDTH,
    height: BUBBLE_SIZE,
    justifyContent: 'center',
    zIndex: 40,
  },
  tabBar: {
    width: 6,
    height: BUBBLE_SIZE,
    backgroundColor: '#FF5A1F',
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
});
