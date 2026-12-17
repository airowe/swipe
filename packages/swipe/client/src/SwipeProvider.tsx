import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { inspectAtPoint, type InspectResult } from './inspector';
import { SwipeOverlay } from './Overlay';

export type SwipeContextValue = {
  enabled: boolean;
  selection: InspectResult | null;
  inspect: (x: number, y: number) => Promise<InspectResult | null>;
};

const SwipeContext = createContext<SwipeContextValue | null>(null);

export function useSwipe(): SwipeContextValue {
  const value = useContext(SwipeContext);
  if (!value) throw new Error('Swipe: useSwipe must be used inside <SwipeProvider>');
  return value;
}

type SwipeProviderProps = {
  children: ReactNode;
};

export function SwipeProvider({ children }: SwipeProviderProps) {
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const [enabled, setEnabled] = useState(false);
  const [selection, setSelection] = useState<InspectResult | null>(null);
  const [missed, setMissed] = useState(false);

  const inspect = useCallback(async (x: number, y: number): Promise<InspectResult | null> => {
    const result = await inspectAtPoint(rootRef.current, x, y);
    setSelection(result);
    setMissed(result === null);
    return result;
  }, []);

  const contextValue = useMemo<SwipeContextValue>(
    () => ({ enabled, selection, inspect }),
    [enabled, selection, inspect],
  );

  const handleTouchPoint = useCallback(
    (x: number, y: number) => {
      void inspect(x, y);
    },
    [inspect],
  );

  return (
    <SwipeContext.Provider value={contextValue}>
      <View style={styles.root}>
        <View ref={rootRef} style={styles.root} collapsable={false}>
          {children}
        </View>
        {enabled ? (
          <SwipeOverlay selection={selection} missed={missed} onTouchPoint={handleTouchPoint} />
        ) : null}
        <Pressable
          testID="swipe-toggle"
          accessibilityLabel={enabled ? 'Swipe on' : 'Swipe off'}
          style={[styles.toggle, enabled && styles.toggleOn]}
          onPress={() => {
            setEnabled((value) => !value);
            setSelection(null);
            setMissed(false);
          }}
        >
          <Text style={styles.toggleText}>{enabled ? 'Swipe: on' : 'Swipe'}</Text>
        </Pressable>
      </View>
    </SwipeContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toggle: {
    position: 'absolute',
    right: 16,
    bottom: 28,
    zIndex: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 24, 39, 0.9)',
  },
  toggleOn: {
    backgroundColor: '#FF5A1F',
  },
  toggleText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
