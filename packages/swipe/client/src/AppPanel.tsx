import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ActivityIndicator,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type { AppAction, AppFilesInspection } from '../../shared/app';
import { useAnnounce, usePreviewAnnouncements } from './announce';
import { streamAppJob, type AppStartPayload } from './appClient';
import { buildRequireMap, evaluateModule } from './evaluate';
import { Icon } from './Icon';
import { topSafeInset } from './menuHooks';
import { useModalSheet } from './modalSheet';
import { monoFont } from './monoFont';
import { noVersionsReason } from './noVersions';
import { appStatusText, showNavigationNote } from './panelChrome';
import { errorMessage } from './panelText';
import {
  currentVersion,
  initialState,
  previewReducer,
  stripLabel,
  type PreviewAction,
  type PreviewState,
} from './previewState';
import {
  fetchSwipeToken,
  keepVersion,
  type VersionPayload,
} from './redesignClient';
import { bottomPanelMaxHeight } from './redesignPanelLayout';
import { resetComponent, swapComponent } from './registry';
import { baseModules } from './runtimeModules';
import { linesAtScale } from './textScale';
import type { SwipeImpl, SwipeMeta } from './types';
import { useBackButton } from './useBackButton';

type AppPanelProps = {
  kind: Exclude<AppAction, 'Screen'>;
  files: AppFilesInspection;
  serverUrl: string;
  metroOrigin: string | null;
  layoutMeta: SwipeMeta | null;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
  applyTheme?: (exports: Record<string, unknown> | null) => void;
  onDismiss: () => void;
  onKeptChange?: (kept: boolean) => void;
};

const PANEL = '#111827';
const STRIP_HEIGHT = 110;
const STRIP_ROW_HEIGHT = 44;
const SWIPE_THRESHOLD = 36;

export function AppPanel({
  kind,
  files,
  serverUrl,
  metroOrigin,
  layoutMeta,
  prepareVersion,
  applyTheme,
  onDismiss,
  onKeptChange,
}: AppPanelProps) {
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const wrappedLines = linesAtScale(1, fontScale);
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  const [diffOpen, setDiffOpen] = useState(false);
  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const jobIdRef = useRef<string | null>(null);
  const runIdRef = useRef(0);
  const themeExportsRef = useRef<Map<number, Record<string, unknown>>>(new Map());
  const implsRef = useRef<Map<number, SwipeImpl>>(new Map());
  const keptRef = useRef(false);
  keptRef.current = preview.status === 'kept';
  const applyThemeRef = useRef(applyTheme);
  applyThemeRef.current = applyTheme;
  const layoutMetaRef = useRef(layoutMeta);
  layoutMetaRef.current = layoutMeta;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const onKeptChangeRef = useRef(onKeptChange);
  onKeptChangeRef.current = onKeptChange;
  const [renderError, setRenderError] = useState<string | null>(null);

  const kept = preview.status === 'kept';
  useEffect(() => {
    onKeptChangeRef.current?.(kept);
  }, [kept]);
  useEffect(() => () => onKeptChangeRef.current?.(false), []);

  const commit = useCallback((action: PreviewAction): PreviewState => {
    const next = previewReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch(action);
    return next;
  }, []);

  const applyVersion = useCallback((version: VersionPayload | null) => {
    if (!version) return;
    if (kind === 'Theme') {
      const exports = themeExportsRef.current.get(version.index);
      if (exports) applyThemeRef.current?.(exports);
      return;
    }
    const meta = layoutMetaRef.current;
    const impl = implsRef.current.get(version.index);
    if (meta && impl) {
      swapComponent(meta.id, impl, `nav:${version.index}`);
    }
  }, [kind]);

  useEffect(() => {
    const runId = ++runIdRef.current;
    let cancelled = false;
    const payload: AppStartPayload | null =
      kind === 'Theme'
        ? files.theme
          ? { kind: 'theme', relativeFile: files.theme.relativeFile }
          : null
        : files.layout && layoutMetaRef.current
          ? {
              kind: 'navigation',
              relativeFile: files.layout.relativeFile,
              name: files.layout.name,
              allowedImports: layoutMetaRef.current.imports.map((entry) => entry.source),
            }
          : null;
    if (!payload) {
      commit({ type: 'streamError', error: kind === 'Theme' ? 'No theme file found.' : 'The root layout is not registered with Swipe.' });
      return;
    }
    if (kind === 'Navigation' && layoutMetaRef.current) {
      resetComponent(layoutMetaRef.current.id);
    }
    commit({ type: 'start' });
    void (async () => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        for await (const event of streamAppJob({
          serverUrl,
          payload,
          ...(token ? { token } : {}),
        })) {
          if (runIdRef.current !== runId || cancelled) return;
          if (event.type === 'version') {
            jobIdRef.current = event.jobId;
            if (kind === 'Theme') {
              try {
                const exports = evaluateModule(
                  event.version.code,
                  buildRequireMap([], baseModules()),
                );
                themeExportsRef.current.set(event.version.index, exports);
              } catch (error) {
                console.warn('[swipe] theme failed to load:', (error as Error).message);
                setRenderError('One theme failed to load and was skipped.');
                commit({ type: 'drop' });
                continue;
              }
            } else {
              const meta = layoutMetaRef.current;
              const impl = meta ? await prepareVersion(meta, event.version) : null;
              if (runIdRef.current !== runId || cancelled) return;
              if (!impl) {
                setRenderError('One layout failed to render and was skipped.');
                commit({ type: 'drop' });
                continue;
              }
              implsRef.current.set(event.version.index, impl);
            }
            const next = commit({
              type: 'version',
              jobId: event.jobId,
              version: event.version,
              dropped: event.dropped,
            });
            setRenderError(null);
            applyVersion(currentVersion(next));
          } else if (event.type === 'done') {
            commit({ type: 'done', jobId: event.jobId, dropped: event.dropped, failureReason: event.failureReason });
          }
        }
      } catch (error) {
        if (runIdRef.current !== runId || cancelled) return;
        commit({ type: 'streamError', error: errorMessage(error, serverUrl) });
      }
    })();
    return () => {
      cancelled = true;
      runIdRef.current += 1;
      if (kind === 'Theme') {
        applyThemeRef.current?.(null);
      } else if (layoutMetaRef.current && !keptRef.current) {
        resetComponent(layoutMetaRef.current.id);
      }
    };
  }, [applyVersion, commit, files, kind, metroOrigin, prepareVersion, serverUrl]);

  const move = useCallback(
    (delta: number) => {
      const next = commit({ type: 'move', delta });
      applyVersion(currentVersion(next));
    },
    [applyVersion, commit],
  );

  const canSwipe =
    preview.versions.length > 1 &&
    (preview.status === 'streaming' || preview.status === 'ready' || preview.status === 'error');
  const canSwipeRef = useRef(canSwipe);
  canSwipeRef.current = canSwipe;
  const moveRef = useRef(move);
  moveRef.current = move;
  const stripPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          canSwipeRef.current && Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderRelease: (_, gesture) => {
          if (!canSwipeRef.current) return;
          if (gesture.dx <= -SWIPE_THRESHOLD) moveRef.current(1);
          else if (gesture.dx >= SWIPE_THRESHOLD) moveRef.current(-1);
        },
      }),
    [],
  );

  const discard = useCallback(() => {
    runIdRef.current += 1;
    if (kind === 'Theme') {
      applyThemeRef.current?.(null);
    } else if (layoutMetaRef.current) {
      resetComponent(layoutMetaRef.current.id);
    }
    onDismissRef.current();
  }, [kind]);

  const keep = useCallback(async () => {
    const state = stateRef.current;
    const version = currentVersion(state);
    if (!state.jobId || !version || state.status === 'keeping' || state.status === 'kept') return;
    setDiffOpen(false);
    commit({ type: 'keepStart' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await keepVersion(
        serverUrl,
        state.jobId,
        version.index,
        fetch,
        token ?? undefined,
      );
      if (kind === 'Theme') applyThemeRef.current?.(null);
      commit({
        type: 'keepDone',
        file: result.file,
        diff: result.diff,
        ...(result.files ? { files: result.files } : {}),
      });
    } catch (error) {
      commit({ type: 'keepError', error: errorMessage(error, serverUrl) });
    }
  }, [commit, kind, metroOrigin, serverUrl]);

  const modal = useModalSheet(diffOpen);
  usePreviewAnnouncements(preview, 'versions');
  useAnnounce(renderError);
  const readyCount = preview.versions.length;
  const keeping = preview.status === 'keeping';
  useBackButton(() => {
    if (diffOpen) setDiffOpen(false);
    else if (kept) onDismiss();
    else if (!keeping) discard();
  });
  const error = preview.error ?? renderError ?? noVersionsReason(preview);
  const statusText = appStatusText({
    kind,
    status: preview.status,
    readyCount,
    keepingFile: preview.kept?.file ?? files.layout?.relativeFile ?? files.theme?.relativeFile ?? '',
  });
  const keptTitle = preview.kept
    ? preview.kept.files && preview.kept.files.length > 1
      ? `Kept ${preview.kept.files.length} files`
      : `Kept ${preview.kept.file}`
    : '';

  return (
    <View
      style={[styles.bottomChrome, { maxHeight: bottomPanelMaxHeight(windowHeight, topSafeInset()) }]}
      testID="app-panel"
      {...modal}
    >
      {!kept ? (
        <>
          <ScrollView
            style={styles.sheet}
            contentContainerStyle={styles.sheetContent}
            alwaysBounceVertical={false}
            testID="app-sheet"
          >
            <View style={[styles.headerRow, fontScale > 1 && styles.headerRowWrapped]}>
              <Text style={styles.title} testID="app-title">
                {kind}
              </Text>
              {statusText ? (
                <Text testID="app-status" style={styles.status} numberOfLines={wrappedLines}>
                  {statusText}
                </Text>
              ) : null}
              {readyCount > 0 ? (
                <Text testID="app-counter" style={styles.counter}>
                  {readyCount} ready{preview.dropped > 0 ? ` · ${preview.dropped} dropped` : ''}
                </Text>
              ) : null}
            </View>
            {showNavigationNote(kind, readyCount) ? (
              <Text testID="app-note" style={styles.note} numberOfLines={wrappedLines}>
                Swiping resets screen state.
              </Text>
            ) : null}
            {error ? (
              <Text testID="app-error" style={styles.error}>
                {error}
              </Text>
            ) : null}
          </ScrollView>
          <View style={styles.strip} testID="swipe-strip" {...stripPan.panHandlers}>
            <View style={styles.stripNav}>
              <Pressable
                testID="swipe-prev"
                accessibilityRole="button"
                accessibilityLabel="Previous version"
                accessibilityState={{ disabled: !canSwipe }}
                style={styles.stripArrowButton}
                onPress={() => move(-1)}
              >
                <Text allowFontScaling={false} style={styles.stripArrow}>‹</Text>
              </Pressable>
              <View style={styles.stripLabelWrap}>
                <Text testID="swipe-label" style={styles.stripLabel} numberOfLines={wrappedLines}>
                  {stripLabel(preview)}
                </Text>
              </View>
              <Pressable
                testID="swipe-next"
                accessibilityRole="button"
                accessibilityLabel="Next version"
                accessibilityState={{ disabled: !canSwipe }}
                style={styles.stripArrowButton}
                onPress={() => move(1)}
              >
                <Text allowFontScaling={false} style={styles.stripArrow}>›</Text>
              </Pressable>
            </View>
            <View style={styles.stripActions}>
              <Pressable
                testID="swipe-discard"
                accessibilityRole="button"
                accessibilityLabel="Discard"
                style={[styles.actionButton, styles.discardButton]}
                disabled={keeping}
                onPress={discard}
              >
                <Icon name="close" size={20} color="#FFFFFF" />
              </Pressable>
              <Pressable
                testID="swipe-keep"
                accessibilityRole="button"
                accessibilityLabel="Keep"
                accessibilityState={{ busy: keeping }}
                style={[
                  styles.actionButton,
                  styles.keepButton,
                  (keeping || readyCount === 0) && styles.disabled,
                ]}
                disabled={keeping || readyCount === 0}
                onPress={() => {
                  void keep();
                }}
              >
                {keeping ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Icon name="keep" size={20} color="#FFFFFF" />
                )}
              </Pressable>
            </View>
          </View>
        </>
      ) : null}

      {kept && preview.kept && !diffOpen ? (
        <View style={styles.keptCard} testID="swipe-kept">
          <Text style={styles.keptTitle} numberOfLines={wrappedLines} testID="kept-title">
            {keptTitle}
          </Text>
          <Pressable
            testID="view-diff"
            accessibilityRole="button"
            accessibilityLabel="View diff"
            style={styles.viewDiffButton}
            onPress={() => setDiffOpen(true)}
          >
            <Icon name="view" size={20} color="#A7F3D0" />
          </Pressable>
          <Pressable
            testID="swipe-done"
            accessibilityRole="button"
            accessibilityLabel="Done"
            style={styles.doneButton}
            onPress={onDismiss}
          >
            <Icon name="keep" size={20} color="#FFFFFF" />
          </Pressable>
        </View>
      ) : null}

      {kept && preview.kept && diffOpen ? (
        <View style={styles.diffSheet} testID="swipe-diff">
          <View style={styles.diffHeader}>
            <Text style={styles.diffTitle} numberOfLines={1}>
              Diff · {preview.kept.file}
            </Text>
            <Pressable
              testID="diff-close"
              accessibilityRole="button"
              accessibilityLabel="Close diff"
              style={styles.doneButton}
              onPress={() => setDiffOpen(false)}
            >
              <Icon name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
          <ScrollView style={styles.diffScroll} contentContainerStyle={styles.diffContent}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Text testID="swipe-diff-text" style={styles.diffText}>
                {preview.kept.diff || '(no diff: file matches HEAD)'}
              </Text>
            </ScrollView>
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bottomChrome: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 24,
    zIndex: 30,
    gap: 6,
  },
  sheet: {
    flexGrow: 0,
    borderRadius: 16,
    backgroundColor: PANEL,
  },
  sheetContent: {
    padding: 12,
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerRowWrapped: {
    flexWrap: 'wrap',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  counter: {
    marginLeft: 'auto',
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  status: {
    flexShrink: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  note: {
    color: '#FDE68A',
    fontSize: 12,
  },
  error: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  strip: {
    minHeight: STRIP_HEIGHT,
    padding: 8,
    gap: 6,
    borderRadius: 16,
    backgroundColor: PANEL,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  stripNav: {
    minHeight: STRIP_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stripArrowButton: {
    width: 56,
    height: STRIP_ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  stripArrow: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '700',
    lineHeight: 32,
  },
  stripLabelWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  stripActions: {
    height: STRIP_ROW_HEIGHT,
    flexDirection: 'row',
    gap: 8,
  },
  actionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: STRIP_ROW_HEIGHT,
    borderRadius: 12,
  },
  discardButton: {
    backgroundColor: '#374151',
  },
  keepButton: {
    backgroundColor: '#FF5A1F',
  },
  disabled: {
    opacity: 0.5,
  },
  keptCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    paddingLeft: 14,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: 8,
  },
  keptTitle: {
    flex: 1,
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
  viewDiffButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  doneButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#FF5A1F',
  },
  diffSheet: {
    position: 'absolute',
    top: -430,
    left: 2,
    right: 2,
    bottom: 0,
    zIndex: 40,
    borderRadius: 16,
    backgroundColor: '#0B1220',
    padding: 12,
    gap: 10,
  },
  diffHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  diffTitle: {
    flexShrink: 1,
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
  diffScroll: {
    flex: 1,
  },
  diffContent: {
    paddingBottom: 12,
  },
  diffText: {
    color: '#E5E7EB',
    fontSize: 11,
    lineHeight: 16,
    fontFamily: monoFont(),
  },
});
