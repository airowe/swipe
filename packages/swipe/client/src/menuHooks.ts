import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, NativeModules, Platform, StatusBar } from 'react-native';
import { getMenuState, subscribeMenu, type Insets } from './menuState';

export function useMenuState() {
  return useSyncExternalStore(subscribeMenu, getMenuState, getMenuState);
}

export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active) setReduce(value);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduce;
}

export const SAFE_EDGE = 8;
export const SAFE_BOTTOM = 24;

type StatusBarModule = { getConstants?: () => { HEIGHT?: number } };

export function topSafeInset(): number {
  if (Platform.OS === 'ios') {
    const height = (NativeModules.StatusBarManager as StatusBarModule | undefined)?.getConstants?.()
      ?.HEIGHT;
    if (typeof height === 'number' && height > 0) return height + 8;
    return 52;
  }
  return (StatusBar.currentHeight ?? 24) + 8;
}

export function menuInsets(): Insets {
  return { top: topSafeInset(), bottom: SAFE_BOTTOM };
}
