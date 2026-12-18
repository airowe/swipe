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
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { silenceRenderErrorDialog } from './errorDialog';
import { buildRequireMap, evaluateComponent } from './evaluate';
import { inspectAtPoint, type InspectResult } from './inspector';
import { SwipeOverlay } from './Overlay';
import { RedesignPanel, type VoiceRecorder } from './RedesignPanel';
import type { OverlayFrame } from './designOverlay';
import { getLastProps, resetComponent } from './registry';
import type { VersionPayload } from './redesignClient';
import { baseModules } from './runtimeModules';
import {
  DEFAULT_SERVER_URL,
  currentScriptUrl,
  metroOriginFromScriptUrl,
  serverUrlFromScriptUrl,
} from './serverUrl';
import type { ReferenceImage } from './referenceImage';
import { measureFiber, scrollIntoView } from './scrollIntoView';
import type { SwipeImpl, SwipeMeta } from './types';
import { VersionProbe } from './VersionProbe';

export { DEFAULT_SERVER_URL };

export type SwipeContextValue = {
  enabled: boolean;
  selection: InspectResult | null;
  versionsShowing: boolean;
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
  pickImage?: (source: 'library' | 'camera') => Promise<ReferenceImage | null>;
  voice?: VoiceRecorder;
};

export function SwipeProvider({
  children,
  serverUrl: serverUrlProp,
  pickImage,
  voice,
}: SwipeProviderProps) {
  const [discovery] = useState(() => {
    const scriptUrl = currentScriptUrl();
    return {
      initialServerUrl: serverUrlProp ?? serverUrlFromScriptUrl(scriptUrl),
      metroOrigin: metroOriginFromScriptUrl(scriptUrl),
    };
  });
  const [serverUrl, setServerUrl] = useState(discovery.initialServerUrl);
  const { metroOrigin } = discovery;
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const [enabled, setEnabled] = useState(false);
  const [selection, setSelection] = useState<InspectResult | null>(null);
  const [componentFrame, setComponentFrame] = useState<OverlayFrame | null>(null);
  const [missed, setMissed] = useState(false);
  const [versionsShowing, setVersionsShowing] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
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

  const selectionRef = useRef<InspectResult | null>(selection);
  selectionRef.current = selection;

  const inspect = useCallback(async (x: number, y: number): Promise<InspectResult | null> => {
    const result = await inspectAtPoint(rootRef.current, x, y);
    const previous = selectionRef.current;
    if (previous && previous.meta.id !== result?.meta.id) resetComponent(previous.meta.id);
    selectionRef.current = result;
    setSelection(result);
    setMissed(result === null);
    return result;
  }, []);
  const barHeightRef = useRef(barHeight);
  barHeightRef.current = barHeight;

  const refreshSelectionFrame = useCallback(async () => {
    const current = selectionRef.current;
    if (!current?.fiber) return;
    const rect = await measureFiber(current.fiber);
    if (!rect) return;
    const latest = selectionRef.current;
    if (!latest || latest.meta.id !== current.meta.id) return;
    setComponentFrame({ left: rect.x, top: rect.y, width: rect.width, height: rect.height });
  }, []);

  useEffect(() => {
    setComponentFrame(null);
    if (!selection) return;
    let cancelled = false;
    void measureFiber(selection.fiber).then((rect) => {
      if (cancelled || !rect) return;
      setComponentFrame({ left: rect.x, top: rect.y, width: rect.width, height: rect.height });
    });
    return () => {
      cancelled = true;
    };
  }, [selection]);

  const scrollSelectionIntoView = useCallback(
    (visibleTop = 62) => {
      const current = selectionRef.current;
      if (!current?.fiber) return;
      const visibleBottom = Dimensions.get('window').height - barHeightRef.current - 16;
      setTimeout(() => {
        void scrollIntoView(current.fiber, { visibleTop, visibleBottom }).then(() => {
          setTimeout(() => void refreshSelectionFrame(), 350);
        });
      }, 150);
    },
    [refreshSelectionFrame],
  );

  useEffect(() => {
    if (versionsShowing) scrollSelectionIntoView();
  }, [versionsShowing, barHeight, scrollSelectionIntoView]);

  const [overlayTracking, setOverlayTracking] = useState(false);
  useEffect(() => {
    if (!overlayTracking || !selection) return;
    void refreshSelectionFrame();
    const timer = setInterval(() => void refreshSelectionFrame(), 250);
    return () => clearInterval(timer);
  }, [overlayTracking, selection, refreshSelectionFrame]);

  const panelHeightRef = useRef(0);
  const handlePanelHeight = useCallback(
    (height: number) => {
      if (Math.abs(height - panelHeightRef.current) < 4) return;
      panelHeightRef.current = height;
      scrollSelectionIntoView(height + 8);
    },
    [scrollSelectionIntoView],
  );

  const prepareVersion = useCallback(
    async (meta: SwipeMeta, version: VersionPayload): Promise<SwipeImpl | null> => {
      let impl: SwipeImpl;
      try {
        const requireFn = buildRequireMap(meta.imports, baseModules());
        impl = evaluateComponent(version.code, meta.name, requireFn);
      } catch (error) {
        console.warn('[swipe] version failed to evaluate:', (error as Error).message);
        return null;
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
        return null;
      }
      return impl;
    },
    [silenceRenderErrors, restoreConsole],
  );

  const contextValue = useMemo<SwipeContextValue>(
    () => ({ enabled, selection, versionsShowing, inspect }),
    [enabled, selection, versionsShowing, inspect],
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
          <SwipeOverlay
            selection={selection}
            missed={missed}
            showHighlight={!versionsShowing}
            onTouchPoint={handleTouchPoint}
          />
        ) : null}
        {enabled && selection ? (
          <RedesignPanel
            key={selection.meta.id}
            meta={selection.meta}
            frame={componentFrame ?? selection.frame}
            serverUrl={serverUrl}
            metroOrigin={metroOrigin}
            onServerUrlChange={setServerUrl}
            prepareVersion={prepareVersion}
            onDismiss={() => {
              setSelection(null);
              setVersionsShowing(false);
            }}
            onVersionsShowingChange={setVersionsShowing}
            onBarHeightChange={setBarHeight}
            onPanelHeightChange={handlePanelHeight}
            onOverlayVisibleChange={setOverlayTracking}
            onVersionShown={scrollSelectionIntoView}
            pickImage={pickImage}
            voice={voice}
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
            setVersionsShowing(false);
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
    backgroundColor: '#111827',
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
