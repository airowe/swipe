import { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder, StyleSheet } from 'react-native';
import { Icon } from './Icon';
import { menuInsets, SAFE_EDGE, useMenuState, useReduceMotion } from './menuHooks';
import {
  bubbleBasePosition,
  clampBubbleY,
  dispatchMenu,
  resolveBubbleRelease,
  type Side,
} from './menuState';

type MenuBubbleProps = {
  hasSelection: boolean;
  onToggleOff: () => void;
};

export const BUBBLE_SIZE = 44;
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
        },
        onPanResponderMove: (_, gesture) => {
          if (Math.hypot(gesture.dx, gesture.dy) > 4) movedRef.current = true;
          offset.setValue({ x: gesture.dx, y: gesture.dy });
        },
        onPanResponderRelease: (_, gesture) => {
          if (!movedRef.current) {
            offset.setValue({ x: 0, y: 0 });
            handleTap();
            return;
          }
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
            vx: gesture.vx,
            width: screen.width,
            height: screen.height,
            insets: menuInsets(),
            bubbleSize: BUBBLE_SIZE,
          });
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

  if (menu.mode === 'hidden') return null;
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
      <Icon name="swipe" size={22} color="#FFFFFF" />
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
    backgroundColor: '#FF5A1F',
    zIndex: 40,
  },
});
