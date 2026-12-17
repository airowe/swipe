import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { silenceRenderErrorDialog } from './errorDialog';
import { buildRequireMap, evaluateComponent } from './evaluate';
import { inspectAtPoint, type InspectResult } from './inspector';
import { SwipeOverlay } from './Overlay';
import { RedesignPanel } from './RedesignPanel';
import { getLastProps, swapComponent } from './registry';
import type { VersionPayload } from './redesignClient';
import { baseModules } from './runtimeModules';
import type { SwipeImpl, SwipeMeta } from './types';
import { VersionProbe } from './VersionProbe';

export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4318';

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

type ProbeState = {
  key: number;
  impl: SwipeImpl;
  props: Record<string, unknown>;
  finish: (ok: boolean) => void;
};

type SwipeProviderProps = {
  children: ReactNode;
  serverUrl?: string;
};

export function SwipeProvider({ children, serverUrl = DEFAULT_SERVER_URL }: SwipeProviderProps) {
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const [enabled, setEnabled] = useState(false);
  const [selection, setSelection] = useState<InspectResult | null>(null);
  const [missed, setMissed] = useState(false);
  const [probe, setProbe] = useState<ProbeState | null>(null);
  const probeKeyRef = useRef(0);
  const silencedConsoleRef = useRef<typeof console.error | null>(null);
  const restoreDialogRef = useRef<(() => void) | null>(null);

  const silenceRenderErrors = useCallback(() => {
    if (!silencedConsoleRef.current) {
      silencedConsoleRef.current = console.error;
      console.error = () => {};
    }
    if (!restoreDialogRef.current) {
      restoreDialogRef.current = silenceRenderErrorDialog();
    }
  }, []);

  const restoreConsole = useCallback((delayMs: number) => {
    setTimeout(() => {
      if (silencedConsoleRef.current) {
        console.error = silencedConsoleRef.current;
        silencedConsoleRef.current = null;
      }
      restoreDialogRef.current?.();
      restoreDialogRef.current = null;
    }, delayMs);
  }, []);

  useEffect(
    () => () => {
      if (silencedConsoleRef.current) {
        console.error = silencedConsoleRef.current;
        silencedConsoleRef.current = null;
      }
      restoreDialogRef.current?.();
      restoreDialogRef.current = null;
    },
    [],
  );

  const inspect = useCallback(async (x: number, y: number): Promise<InspectResult | null> => {
    const result = await inspectAtPoint(rootRef.current, x, y);
    setSelection(result);
    setMissed(result === null);
    return result;
  }, []);

  const applyVersion = useCallback(
    async (meta: SwipeMeta, version: VersionPayload): Promise<boolean> => {
      let impl: SwipeImpl;
      try {
        const requireFn = buildRequireMap(meta.imports, baseModules());
        impl = evaluateComponent(version.code, meta.name, requireFn);
      } catch (error) {
        console.warn('[swipe] version failed to evaluate:', (error as Error).message);
        return false;
      }
      const passed = await new Promise<boolean>((resolve) => {
        probeKeyRef.current += 1;
        silenceRenderErrors();
        setProbe({
          key: probeKeyRef.current,
          impl,
          props: getLastProps(meta.id) ?? {},
          finish: (ok) => {
            restoreConsole(500);
            resolve(ok);
          },
        });
      });
      if (!passed) {
        console.warn('[swipe] version dropped: render threw');
        return false;
      }
      swapComponent(meta.id, impl, version.signature);
      return true;
    },
    [silenceRenderErrors, restoreConsole],
  );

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
        {enabled && selection ? (
          <RedesignPanel
            key={selection.meta.id}
            meta={selection.meta}
            serverUrl={serverUrl}
            applyVersion={applyVersion}
          />
        ) : null}
        {probe ? (
          <VersionProbe
            key={probe.key}
            impl={probe.impl}
            props={probe.props}
            onResult={(ok) => {
              const current = probe;
              setProbe(null);
              current.finish(ok);
            }}
          />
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
