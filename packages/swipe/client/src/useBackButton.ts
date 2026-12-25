import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

// Android's back button. Something open in Swipe takes it before the app does;
// with null it stays with the app. iOS has no such button and never calls this.
export function useBackButton(onBack: (() => void) | null): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const active = onBack !== null;
  useEffect(() => {
    if (!active) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBackRef.current?.();
      return true;
    });
    return () => subscription.remove();
  }, [active]);
}
