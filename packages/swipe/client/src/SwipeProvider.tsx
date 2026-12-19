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
import { ActivityIndicator, Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { silenceRenderErrorDialog } from './errorDialog';
import { buildRequireMap, evaluateComponent } from './evaluate';
import { inspectAtPoint, type InspectResult } from './inspector';
import type { OnDeviceAssistant } from './onDevice';
import { loadOnDeviceAssistant, resolveOnDeviceAssistant } from './onDeviceRuntime';
import { showToggleRow } from './panelText';
import { scrollBoundsForChrome, type ChromeInfo } from './menuState';
import { menuInsets, useMenuState } from './menuHooks';
import { countSwipeInstances } from './fiberWalk';
import { Icon } from './Icon';
import { SwipeOverlay, type InstanceRect } from './Overlay';
import { AppPanel } from './AppPanel';
import { inspectApp } from './appClient';
import { RedesignPanel, type VoiceRecorder } from './RedesignPanel';
import type { OverlayFrame } from './designOverlay';
import { getComponentList, getLastProps, resetComponent } from './registry';
import { fetchSwipeToken, type VersionPayload } from './redesignClient';
import { baseModules } from './runtimeModules';
import {
  DEFAULT_SERVER_URL,
  currentScriptUrl,
  metroOriginFromScriptUrl,
  serverUrlFromScriptUrl,
} from './serverUrl';
import type { ReferenceImage } from './referenceImage';
import {
  createDragScroll,
  measureFiber,
  measureOtherInstanceFrames,
  scrollIntoView,
  type DragScroll,
} from './scrollIntoView';
import { frameMoved, outlineFrame, SELECTION_FRAME_POLL_MS } from './selectionFrame';
import type { SwipeImpl, SwipeMeta } from './types';
import type { AppAction, AppFilesInspection } from '../../shared/app';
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
  applyTheme?: (exports: Record<string, unknown> | null) => void;
  onDevice?: boolean;
};

export function SwipeProvider({
  children,
  serverUrl: serverUrlProp,
  pickImage,
  voice,
  applyTheme,
  onDevice: onDeviceEnabled = true,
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
  const [adjustShowing, setAdjustShowing] = useState(false);
  const [pillExpanded, setPillExpanded] = useState(false);
  const [instanceCount, setInstanceCount] = useState(1);
  const [otherFrames, setOtherFrames] = useState<InstanceRect[]>([]);
  const [deleteSignal, setDeleteSignal] = useState(0);
  const otherFramesRef = useRef<InstanceRect[]>([]);
  const [panelKept, setPanelKept] = useState(false);
  const menu = useMenuState();
  const [chrome, setChrome] = useState<ChromeInfo>({
    dock: 'bottom',
    visible: false,
    height: 0,
    keyboardHeight: 0,
  });
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  const [appAction, setAppAction] = useState<AppAction | null>(null);
  const [appFiles, setAppFiles] = useState<AppFilesInspection | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [appLoading, setAppLoading] = useState(false);
  const [probe, setProbe] = useState<ProbeState | null>(null);
  const [onDeviceAssistant, setOnDeviceAssistant] = useState<OnDeviceAssistant | null>(null);
  useEffect(() => {
    let cancelled = false;
    setOnDeviceAssistant(null);
    void resolveOnDeviceAssistant(onDeviceEnabled, loadOnDeviceAssistant).then((assistant) => {
      if (!cancelled && assistant) setOnDeviceAssistant(assistant);
    });
    return () => {
      cancelled = true;
    };
  }, [onDeviceEnabled]);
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
  const chromeRef = useRef(chrome);
  chromeRef.current = chrome;
  const menuRef = useRef(menu);
  menuRef.current = menu;

  const componentFrameRef = useRef<OverlayFrame | null>(componentFrame);
  componentFrameRef.current = componentFrame;

  const refreshSelectionFrame = useCallback(async () => {
    const current = selectionRef.current;
    if (!current?.fiber) return;
    const rect = await measureFiber(current.fiber);
    if (!rect) return;
    const latest = selectionRef.current;
    if (!latest || latest.meta.id !== current.meta.id) return;
    const next = { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
    if (!frameMoved(componentFrameRef.current, next)) return;
    componentFrameRef.current = next;
    setComponentFrame(next);
  }, []);

  const refreshOtherFrames = useCallback(async () => {
    const current = selectionRef.current;
    if (!current?.fiber) {
      if (otherFramesRef.current.length > 0) {
        otherFramesRef.current = [];
        setOtherFrames([]);
      }
      return;
    }
    const rects = await measureOtherInstanceFrames(current.fiber, current.meta.id);
    if (JSON.stringify(rects) !== JSON.stringify(otherFramesRef.current)) {
      otherFramesRef.current = rects;
      setOtherFrames(rects);
    }
  }, []);

  useEffect(() => {
    setInstanceCount(selection ? Math.max(1, countSwipeInstances(selection.fiber, selection.meta.id)) : 1);
    void refreshOtherFrames();
  }, [selection, refreshOtherFrames]);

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

  const scrollSelectionIntoView = useCallback(() => {
    const current = selectionRef.current;
    if (!current?.fiber) return;
    const activeChrome = chromeRef.current;
    const insets = menuInsets();
    const bounds = scrollBoundsForChrome({
      windowHeight: Dimensions.get('window').height,
      dock: activeChrome.dock,
      chromeHeight: activeChrome.height,
      keyboardHeight: activeChrome.keyboardHeight,
      visible: activeChrome.visible,
      topInset: insets.top,
      bottomInset: insets.bottom,
    });
    setTimeout(() => {
      void scrollIntoView(current.fiber, bounds).then(() => {
        setTimeout(() => void refreshSelectionFrame(), 350);
      });
    }, 150);
  }, [refreshSelectionFrame]);

  useEffect(() => {
    if (
      versionsShowing ||
      adjustShowing ||
      pillExpanded ||
      chrome.visible ||
      chrome.keyboardHeight > 0 ||
      menu.dock === 'top'
    ) {
      scrollSelectionIntoView();
    }
  }, [
    versionsShowing,
    adjustShowing,
    pillExpanded,
    chrome.dock,
    chrome.height,
    chrome.keyboardHeight,
    chrome.visible,
    menu.dock,
    menu.mode,
    scrollSelectionIntoView,
  ]);

  useEffect(() => {
    if (!enabled || !selection) return;
    void refreshSelectionFrame();
    void refreshOtherFrames();
    const timer = setInterval(() => {
      void refreshSelectionFrame();
      void refreshOtherFrames();
    }, SELECTION_FRAME_POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, selection, refreshSelectionFrame, refreshOtherFrames]);

  useEffect(() => {
    if (!enabled || !selection) return;
    void refreshSelectionFrame();
  }, [chrome.height, enabled, selection, refreshSelectionFrame]);

  const liveFrame = outlineFrame(selection?.frame, componentFrame);

  const prepareVersion = useCallback(
    async (meta: SwipeMeta, version: VersionPayload): Promise<SwipeImpl | null> => {
      let impl: SwipeImpl;
      try {
        const baseRequire = buildRequireMap(meta.imports, baseModules());
        const requireFn = version.assetRequire
          ? (source: string) =>
              source === version.assetRequire
                ? ({ uri: version.assetUri ?? '' } as unknown as Record<string, unknown>)
                : baseRequire(source)
          : baseRequire;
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
      if (appAction) return;
      void inspect(x, y);
    },
    [appAction, inspect],
  );
  const overlayInteractive = enabled && !versionsShowing && !appAction && menu.mode !== 'hidden';
  const dragScrollRef = useRef<{
    pendingY: number | null;
    controller: DragScroll | null;
    cancelled: boolean;
  } | null>(null);

  const startPageDrag = useCallback((startY: number) => {
    const current = selectionRef.current;
    const state = {
      pendingY: null as number | null,
      controller: null as DragScroll | null,
      cancelled: false,
    };
    dragScrollRef.current = state;
    if (!current?.fiber) return;
    void createDragScroll(current.fiber, startY).then((controller) => {
      if (!controller || state.cancelled) return;
      state.controller = controller;
      if (state.pendingY !== null) controller.moveTo(state.pendingY);
    });
  }, []);

  const movePageDrag = useCallback((pageY: number) => {
    const state = dragScrollRef.current;
    if (!state) return;
    state.pendingY = pageY;
    state.controller?.moveTo(pageY);
  }, []);

  const endPageDrag = useCallback(() => {
    const state = dragScrollRef.current;
    if (state) state.cancelled = true;
    dragScrollRef.current = null;
    void refreshSelectionFrame();
  }, [refreshSelectionFrame]);

  const disableSwipe = useCallback(() => {
    setEnabled(false);
    setSelection(null);
    setMissed(false);
    setVersionsShowing(false);
    setAppMenuOpen(false);
    setAppAction(null);
    setAppFiles(null);
    setAppError(null);
  }, []);

  const closeAppAction = useCallback(() => {
    setAppAction(null);
    setAppFiles(null);
  }, []);

  const startAppAction = useCallback(
    async (kind: AppAction) => {
      if (appLoading) return;
      setAppError(null);
      setAppLoading(true);
      try {
        const token = await fetchSwipeToken(metroOrigin);
        const files = await inspectApp(serverUrl, fetch, token ?? undefined);
        if (kind === 'Theme' && !files.theme) {
          setAppError('No theme or colors file found in this app.');
          return;
        }
        if (kind === 'Navigation' && !files.layout) {
          setAppError('No root layout file found in this app.');
          return;
        }
        setSelection(null);
        setMissed(false);
        setVersionsShowing(false);
        setAppFiles(files);
        setAppAction(kind);
        setAppMenuOpen(false);
      } catch (error) {
        setAppError(error instanceof Error ? error.message : String(error));
      } finally {
        setAppLoading(false);
      }
    },
    [appLoading, metroOrigin, serverUrl],
  );

  const layoutMeta = useMemo(() => {
    if (appAction !== 'Navigation' || !appFiles?.layout) return null;
    const layout = appFiles.layout;
    return (
      getComponentList().find(
        (entry) =>
          entry.meta.relativeFile === layout.relativeFile && entry.meta.name === layout.name,
      )?.meta ?? null
    );
  }, [appAction, appFiles]);

  return (
    <SwipeContext.Provider value={contextValue}>
      <View style={styles.root}>
        <View ref={rootRef} style={styles.root} collapsable={false}>
          {children}
        </View>
        {enabled ? (
          <SwipeOverlay
            selection={selection}
            frame={liveFrame}
            count={instanceCount}
            otherFrames={otherFrames}
            onDelete={() => setDeleteSignal((value) => value + 1)}
            missed={missed}
            showHighlight={overlayInteractive}
            onTouchPoint={handleTouchPoint}
            onDragStart={startPageDrag}
            onDragMove={movePageDrag}
            onDragEnd={endPageDrag}
          />
        ) : null}
        {enabled && selection ? (
          <RedesignPanel
            key={selection.meta.id}
            meta={selection.meta}
            frame={liveFrame ?? selection.frame}
            serverUrl={serverUrl}
            metroOrigin={metroOrigin}
            onServerUrlChange={setServerUrl}
            prepareVersion={prepareVersion}
            onDismiss={() => {
              setSelection(null);
              setVersionsShowing(false);
            }}
            onVersionsShowingChange={setVersionsShowing}
            onChromeChange={setChrome}
            onVersionShown={scrollSelectionIntoView}
            onAdjustShown={refreshSelectionFrame}
            onAdjustShowingChange={setAdjustShowing}
            onKeptChange={setPanelKept}
            onPillExpandedChange={setPillExpanded}
            instanceCount={instanceCount}
            deleteSignal={deleteSignal}
            onSwipeOff={disableSwipe}
            onAppAction={startAppAction}
            appLoading={appLoading}
            appError={appError}
            pickImage={pickImage}
            voice={voice}
            onDevice={onDeviceAssistant}
          />
        ) : null}
        {enabled && appAction && appFiles ? (
          <AppPanel
            key={appAction}
            kind={appAction}
            files={appFiles}
            serverUrl={serverUrl}
            metroOrigin={metroOrigin}
            layoutMeta={layoutMeta}
            prepareVersion={prepareVersion}
            applyTheme={applyTheme}
            onDismiss={closeAppAction}
            onKeptChange={setPanelKept}
          />
        ) : null}
        {enabled && appMenuOpen && !appAction ? (
          <View style={styles.appMenu} testID="app-menu">
            {appError ? (
              <Text style={styles.appMenuError} testID="app-error">
                {appError}
              </Text>
            ) : null}
            {appLoading ? (
              <ActivityIndicator size="small" color="#A7F3D0" testID="app-loading" />
            ) : (
              <View style={styles.appMenuButtons}>
                <Pressable
                  testID="app-action-theme"
                  accessibilityRole="button"
                  accessibilityLabel="Theme"
                  style={styles.appMenuButton}
                  onPress={() => void startAppAction('Theme')}
                >
                  <Icon name="theme" size={22} color="#A7F3D0" />
                </Pressable>
                <Pressable
                  testID="app-action-navigation"
                  accessibilityRole="button"
                  accessibilityLabel="Navigation"
                  style={styles.appMenuButton}
                  onPress={() => void startAppAction('Navigation')}
                >
                  <Icon name="navigation" size={22} color="#A7F3D0" />
                </Pressable>
              </View>
            )}
          </View>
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
        {showToggleRow({ appActionActive: appAction !== null, kept: panelKept }) &&
        !(enabled && selection) ? (
          <View style={styles.toggleRow}>
            {enabled ? (
              <Pressable
                testID="swipe-app-toggle"
                accessibilityRole="button"
                accessibilityLabel={appMenuOpen ? 'Close app actions' : 'App actions'}
                style={[styles.toggle, styles.appToggle, appMenuOpen && styles.appToggleOn]}
                onPress={() => {
                  setAppError(null);
                  setAppMenuOpen((open) => !open);
                }}
              >
                <Icon name="scope" size={22} color="#FFFFFF" />
              </Pressable>
            ) : null}
            <Pressable
              testID="swipe-toggle"
              accessibilityRole="button"
              accessibilityLabel={enabled ? 'Swipe on' : 'Swipe off'}
              style={[styles.toggle, enabled && styles.toggleOn]}
              onPress={enabled ? disableSwipe : () => setEnabled(true)}
            >
              <Icon name="swipe" size={22} color="#FFFFFF" />
            </Pressable>
          </View>
        ) : null}
      </View>
    </SwipeContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toggleRow: {
    position: 'absolute',
    right: 12,
    bottom: 92,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toggle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: '#111827',
  },
  toggleOn: {
    backgroundColor: '#FF5A1F',
  },
  appToggle: {
    backgroundColor: '#1F2937',
  },
  appToggleOn: {
    backgroundColor: '#374151',
  },
  appMenu: {
    position: 'absolute',
    right: 12,
    bottom: 144,
    zIndex: 21,
    padding: 8,
    borderRadius: 16,
    backgroundColor: '#111827',
    gap: 8,
  },
  appMenuTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  appMenuError: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  appMenuButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  appMenuButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  appMenuButtonText: {
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  toggleText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
