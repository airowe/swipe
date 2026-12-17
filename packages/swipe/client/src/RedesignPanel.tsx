import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ActivityIndicator,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { errorMessage, showRetry, warmingText } from './panelText';
import {
  counterText,
  currentVersion,
  initialState,
  previewReducer,
  versionsShowing,
  type PreviewAction,
  type PreviewState,
} from './previewState';
import {
  fetchPoolStatus,
  keepVersion,
  streamRedesign,
  type PoolStatus,
  type VersionPayload,
} from './redesignClient';
import { resetComponent, swapComponent } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';

type RedesignPanelProps = {
  meta: SwipeMeta;
  serverUrl: string;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
  onDismiss: () => void;
  onVersionsShowingChange: (showing: boolean) => void;
};

const SWIPE_THRESHOLD = 36;
const PANEL = '#111827';

export function RedesignPanel({
  meta,
  serverUrl,
  prepareVersion,
  onDismiss,
  onVersionsShowingChange,
}: RedesignPanelProps) {
  const [complaint, setComplaint] = useState('');
  const [pool, setPool] = useState<PoolStatus | null>(null);
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  const [firstReadyMs, setFirstReadyMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const poolRef = useRef<PoolStatus | null>(pool);
  poolRef.current = pool;

  const showing = versionsShowing(preview);
  const onShowingChangeRef = useRef(onVersionsShowingChange);
  onShowingChangeRef.current = onVersionsShowingChange;
  useEffect(() => {
    onShowingChangeRef.current(showing);
  }, [showing]);
  useEffect(() => () => onShowingChangeRef.current(false), []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      try {
        const status = await fetchPoolStatus(serverUrl);
        if (cancelled) return;
        setPool(status);
        timer = setTimeout(check, status.ready ? 2000 : 800);
      } catch {
        if (cancelled) return;
        setPool(null);
        timer = setTimeout(check, 1500);
      }
    };
    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [serverUrl]);
  const implsRef = useRef<Map<number, SwipeImpl>>(new Map());
  const runIdRef = useRef(0);

  const commit = useCallback((action: PreviewAction): PreviewState => {
    const next = previewReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch(action);
    return next;
  }, []);

  const send = useCallback(async (baseSource?: string) => {
    const trimmed = complaint.trim();
    if (
      !trimmed ||
      (poolRef.current !== null && !poolRef.current.ready) ||
      stateRef.current.status === 'streaming' ||
      stateRef.current.status === 'keeping' ||
      stateRef.current.status === 'kept'
    ) {
      return;
    }
    const runId = ++runIdRef.current;
    implsRef.current = new Map();
    setFirstReadyMs(null);
    setNotice(null);
    commit({ type: 'start' });
    const startedAt = Date.now();
    try {
      for await (const event of streamRedesign({
        serverUrl,
        componentId: meta.id,
        relativeFile: meta.relativeFile,
        name: meta.name,
        signature: meta.signature,
        allowedImports: meta.imports.map((entry) => entry.source),
        complaint: trimmed,
        ...(baseSource !== undefined ? { baseSource } : {}),
      })) {
        if (runIdRef.current !== runId) return;
        if (event.type === 'version') {
          const impl = await prepareVersion(meta, event.version);
          if (runIdRef.current !== runId) return;
          if (!impl) {
            commit({ type: 'drop' });
            continue;
          }
          implsRef.current.set(event.version.index, impl);
          const next = commit({
            type: 'version',
            jobId: event.jobId,
            version: event.version,
            dropped: event.dropped,
          });
          const chosen = currentVersion(next);
          const chosenImpl = chosen ? implsRef.current.get(chosen.index) : undefined;
          if (chosen && chosenImpl) swapComponent(meta.id, chosenImpl, chosen.signature);
          setFirstReadyMs((previous) => {
            if (previous !== null) return previous;
            const elapsed = Date.now() - startedAt;
            console.log(`[swipe] first version ready in ${elapsed}ms`);
            return elapsed;
          });
        } else {
          commit({ type: 'done', jobId: event.jobId, dropped: event.dropped });
        }
      }
    } catch (error) {
      if (runIdRef.current !== runId) return;
      commit({ type: 'streamError', error: errorMessage(error, serverUrl) });
    }
  }, [commit, complaint, meta, prepareVersion, serverUrl]);

  const moreLikeThis = useCallback(() => {
    const chosen = currentVersion(stateRef.current);
    if (chosen) void send(chosen.source);
  }, [send]);

  const move = useCallback(
    (delta: number) => {
      const next = commit({ type: 'move', delta });
      const chosen = currentVersion(next);
      const impl = chosen ? implsRef.current.get(chosen.index) : undefined;
      if (chosen && impl) swapComponent(meta.id, impl, chosen.signature);
    },
    [commit, meta.id],
  );

  const keep = useCallback(async () => {
    const state = stateRef.current;
    const chosen = currentVersion(state);
    if (!state.jobId || !chosen) return;
    commit({ type: 'keepStart' });
    try {
      const result = await keepVersion(serverUrl, state.jobId, chosen.index);
      commit({ type: 'keepDone', file: result.file, diff: result.diff });
    } catch (error) {
      commit({ type: 'keepError', error: errorMessage(error, serverUrl) });
    }
  }, [commit, serverUrl]);

  const discard = useCallback(() => {
    runIdRef.current += 1;
    implsRef.current = new Map();
    resetComponent(meta.id);
    commit({ type: 'discard' });
    setFirstReadyMs(null);
    setNotice('Discarded · file unchanged');
  }, [commit, meta.id]);

  const canSwipe = preview.versions.length > 1 && (preview.status === 'streaming' || preview.status === 'ready' || preview.status === 'error');
  const canSwipeRef = useRef(canSwipe);
  canSwipeRef.current = canSwipe;
  const moveRef = useRef(move);
  moveRef.current = move;

  const panResponder = useMemo(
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

  const chosen = currentVersion(preview);
  const warming = pool !== null && !pool.ready;
  const busy = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const kept = preview.status === 'kept';
  const readyCount = preview.versions.length;
  const versionsActive = readyCount > 0 && chosen !== null && !kept;

  const statusLines = (
    <>
      {warming && pool ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color="#FDE68A" testID="redesign-warming-spinner" />
          <Text testID="redesign-warming" style={styles.warming}>
            {warmingText(pool.warm, pool.total)}
          </Text>
        </View>
      ) : null}
      {busy ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color="#A7F3D0" testID="redesign-loading" />
          <Text testID="redesign-status" style={styles.status}>
            Asking for four redesigns… {readyCount > 0 ? `${readyCount} ready so far` : 'waiting for the first'}
          </Text>
        </View>
      ) : null}
      {preview.status === 'ready' ? (
        <Text testID="redesign-status" style={styles.status}>
          {readyCount > 0
            ? `${readyCount} version${readyCount === 1 ? '' : 's'} ready`
            : 'No usable versions came back. Try again or reword the complaint.'}
          {firstReadyMs !== null ? ` · first in ${(firstReadyMs / 1000).toFixed(1)}s` : ''}
        </Text>
      ) : null}
      {keeping ? (
        <Text testID="redesign-status" style={styles.status}>
          Writing {meta.relativeFile}…
        </Text>
      ) : null}
      {kept && preview.kept ? (
        <Text testID="redesign-status" style={styles.keptStatus}>
          Kept {preview.kept.file}
        </Text>
      ) : null}
      {preview.error ? (
        <Text testID="redesign-status" style={styles.error}>
          {preview.error}
        </Text>
      ) : null}
      {showRetry(preview) ? (
        <Pressable testID="redesign-retry" accessibilityLabel="Try again" style={styles.retry} onPress={() => void send()}>
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      ) : null}
      {notice && preview.status === 'idle' ? (
        <Text testID="redesign-status" style={styles.status}>
          {notice}
        </Text>
      ) : null}
    </>
  );

  const inputRow = (
    <View style={styles.inputRow}>
      <TextInput
        testID="redesign-input"
        style={styles.input}
        value={complaint}
        onChangeText={setComplaint}
        placeholder="What's wrong with it?"
        placeholderTextColor="#9CA3AF"
        editable={!busy && !keeping && !kept && !warming}
        returnKeyType="send"
        onSubmitEditing={() => {
          void send();
        }}
      />
      <Pressable
        testID="redesign-send"
        accessibilityLabel="Send complaint"
        style={[
          styles.sendButton,
          (busy || keeping || kept || warming || !complaintReady(complaint)) && styles.sendDisabled,
        ]}
        disabled={busy || keeping || kept || warming || !complaint.trim()}
        onPress={() => {
          void send();
        }}
      >
        {busy ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.sendText}>Send</Text>
        )}
      </Pressable>
    </View>
  );

  return (
    <>
      {!versionsActive ? (
        <View style={styles.panel} testID="redesign-panel">
          <View style={styles.headerRow}>
            <Text style={styles.title} numberOfLines={1}>
              {meta.name}
            </Text>
            {readyCount > 0 ? (
              <Text testID="redesign-counter" style={styles.counter}>
                {readyCount} ready{preview.dropped > 0 ? ` · ${preview.dropped} dropped` : ''}
              </Text>
            ) : null}
          </View>
          {inputRow}
          {statusLines}
        </View>
      ) : null}

      {versionsActive ? (
        <View style={styles.bottomStack}>
          <View style={styles.bar} testID="swipe-bar">
            <View style={styles.barHeader}>
              <Text testID="swipe-counter" style={styles.counterText}>
                {counterText(preview)}
              </Text>
              <Text testID="swipe-direction" style={styles.directionText} numberOfLines={1}>
                {chosen.direction}
              </Text>
            </View>

            <View style={styles.track} testID="swipe-track" {...panResponder.panHandlers}>
              <Pressable testID="swipe-prev" accessibilityLabel="Previous version" onPress={() => move(-1)} hitSlop={10}>
                <Text style={styles.arrow}>‹</Text>
              </Pressable>
              <View style={styles.dots}>
                {preview.versions.map((version, index) => (
                  <View
                    key={version.index}
                    style={[styles.dot, index === preview.selected && styles.dotActive]}
                  />
                ))}
              </View>
              <Text style={styles.hint}>Swipe left or right</Text>
              <Pressable testID="swipe-next" accessibilityLabel="Next version" onPress={() => move(1)} hitSlop={10}>
                <Text style={styles.arrow}>›</Text>
              </Pressable>
            </View>

            {preview.error ? (
              <Text testID="redesign-status" style={styles.error}>
                {preview.error}
              </Text>
            ) : null}

            <View style={styles.actions}>
              <Pressable
                testID="swipe-more"
                accessibilityLabel="More like this"
                style={[styles.actionButton, styles.moreButton, preview.status !== 'ready' && styles.sendDisabled]}
                disabled={preview.status !== 'ready'}
                onPress={moreLikeThis}
              >
                <Text style={styles.moreText}>More like this</Text>
              </Pressable>
              <Pressable
                testID="swipe-discard"
                accessibilityLabel="Discard"
                style={[styles.actionButton, styles.discardButton]}
                disabled={keeping}
                onPress={discard}
              >
                <Text style={styles.discardText}>Discard</Text>
              </Pressable>
              <Pressable
                testID="swipe-keep"
                accessibilityLabel="Keep"
                style={[styles.actionButton, styles.keepButton, keeping && styles.sendDisabled]}
                disabled={keeping}
                onPress={() => {
                  void keep();
                }}
              >
                {keeping ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.keepText}>Keep</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

      {kept && preview.kept ? (
        <View style={styles.diffSheet} testID="swipe-diff">
          <View style={styles.diffHeader}>
            <Text style={styles.diffTitle} numberOfLines={1}>
              Kept {preview.kept.file}
            </Text>
            <Pressable testID="swipe-done" accessibilityLabel="Done" style={styles.doneButton} onPress={onDismiss}>
              <Text style={styles.doneText}>Done</Text>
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
    </>
  );
}

function complaintReady(complaint: string): boolean {
  return complaint.trim().length > 0;
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    top: 52,
    left: 12,
    right: 12,
    zIndex: 30,
    padding: 12,
    borderRadius: 14,
    backgroundColor: PANEL,
    gap: 8,
  },
  bottomStack: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 8,
    zIndex: 30,
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  counter: {
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    fontSize: 14,
    color: '#111827',
  },
  sendButton: {
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#FF5A1F',
  },
  sendDisabled: {
    opacity: 0.5,
  },
  sendText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  status: {
    flexShrink: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  warming: {
    flexShrink: 1,
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '700',
  },
  keptStatus: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '700',
  },
  error: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  retry: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#374151',
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  bar: {
    zIndex: 30,
    padding: 8,
    borderRadius: 12,
    backgroundColor: PANEL,
    gap: 4,
  },
  barHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  counterText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  directionText: {
    flexShrink: 1,
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '700',
  },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: '#1F2937',
  },
  arrow: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: 4,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#6B7280',
  },
  dotActive: {
    width: 16,
    backgroundColor: '#FF5A1F',
  },
  hint: {
    color: '#9CA3AF',
    fontSize: 11,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  actionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 8,
  },
  moreButton: {
    backgroundColor: '#1F2937',
  },
  discardButton: {
    backgroundColor: '#374151',
  },
  keepButton: {
    backgroundColor: '#FF5A1F',
  },
  moreText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '700',
  },
  discardText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  keepText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  diffSheet: {
    position: 'absolute',
    top: 150,
    left: 12,
    right: 12,
    bottom: 20,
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
  doneButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#FF5A1F',
  },
  doneText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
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
    fontFamily: 'Menlo',
  },
});
