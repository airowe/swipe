import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { insertDestination, isComponentName, streamInsert } from './insertClient';
import { LuceSearch } from './LuceSearch';
import { searchLuce, type LuceSearchEntry, type LuceSearchInput } from './luceClient';
import { OpenUiSearch } from './OpenUiSearch';
import { searchOpenUi, type OpenUiSearchEntry, type OpenUiSearchInput } from './openUiClient';
import {
  DEFAULT_COMPONENT_NAME,
  PLACEMENT_CHOICES,
  initialInsertForm,
  initialInsertOptions,
  insertFormReducer,
  insertOptionsPayload,
  insertPayload,
  selectionChipLabel,
} from './openUiPanel';
import { panelReferencePayload, type PanelReference, type PanelReferenceSheet } from './panelReference';
import { errorMessage } from './panelText';
import { ReusablesSearch } from './ReusablesSearch';
import {
  currentVersion,
  initialState,
  previewReducer,
  stripLabel,
  type PreviewAction,
  type PreviewState,
} from './previewState';
import { fetchSwipeToken, keepVersion, type VersionPayload } from './redesignClient';
import { ReferenceInputs, type PickImage } from './ReferenceInputs';
import { searchReusables, type ReusablesSearchEntry, type ReusablesSearchInput } from './reusablesClient';
import { resetComponent, swapComponent } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';

type InsertPanelProps = {
  meta: SwipeMeta;
  serverUrl: string;
  metroOrigin: string | null;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
  onDismiss: () => void;
  onKeptChange?: (kept: boolean) => void;
  onVersionsShowingChange?: (showing: boolean) => void;
  pickImage?: PickImage;
  mobbinEnabled?: boolean;
};

const ROW_HEIGHT = 44;

export function InsertPanel({
  meta,
  serverUrl,
  metroOrigin,
  prepareVersion,
  onDismiss,
  onKeptChange,
  onVersionsShowingChange,
  pickImage,
  mobbinEnabled = false,
}: InsertPanelProps) {
  const [form, dispatchForm] = useReducer(insertFormReducer, initialInsertForm);
  const { componentName, description, selection } = form;
  const [browsingOpenUi, setBrowsingOpenUi] = useState(false);
  const [browsingReusables, setBrowsingReusables] = useState(false);
  const [browsingLuce, setBrowsingLuce] = useState(false);
  const [reference, setReference] = useState<PanelReference | null>(null);
  const [referenceSheet, setReferenceSheet] = useState<PanelReferenceSheet | null>(null);
  const [fileOverride, setFileOverride] = useState('');
  const [options, setOptions] = useState(initialInsertOptions);
  const optionsResult = useMemo(() => insertOptionsPayload(options), [options]);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const runIdRef = useRef(0);
  const implsRef = useRef<Map<number, SwipeImpl>>(new Map());
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const keptRef = useRef(false);
  keptRef.current = preview.status === 'kept';
  const onKeptChangeRef = useRef(onKeptChange);
  onKeptChangeRef.current = onKeptChange;
  const onShowingChangeRef = useRef(onVersionsShowingChange);
  onShowingChangeRef.current = onVersionsShowingChange;

  const kept = preview.status === 'kept';
  const showing = preview.versions.length > 0 && !kept;
  useEffect(() => {
    onKeptChangeRef.current?.(kept);
  }, [kept]);
  useEffect(() => {
    onShowingChangeRef.current?.(showing);
  }, [showing]);
  useEffect(
    () => () => {
      runIdRef.current += 1;
      onKeptChangeRef.current?.(false);
      onShowingChangeRef.current?.(false);
      if (!keptRef.current) resetComponent(metaRef.current.id);
    },
    [],
  );

  const commit = useCallback((action: PreviewAction): PreviewState => {
    const next = previewReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch(action);
    return next;
  }, []);

  const applyVersion = useCallback((version: VersionPayload | null) => {
    if (!version) return;
    const impl = implsRef.current.get(version.index);
    if (impl) swapComponent(metaRef.current.id, impl, `insert:${version.index}`);
  }, []);

  const name = componentName.trim();
  const complaint = description.trim();
  const nameValid = isComponentName(name);
  const streaming = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const canSend = nameValid && complaint.length > 0 && optionsResult.ok && !streaming && !keeping;

  const send = useCallback(async () => {
    if (!canSend || !optionsResult.ok) return;
    const runId = ++runIdRef.current;
    const target = metaRef.current;
    implsRef.current = new Map();
    resetComponent(target.id);
    setRenderError(null);
    commit({ type: 'start' });
    const override = fileOverride.trim();
    try {
      const token = await fetchSwipeToken(metroOrigin);
      for await (const event of streamInsert({
        serverUrl,
        ...(token ? { token } : {}),
        relativeFile: target.relativeFile,
        name: target.name,
        signature: target.signature,
        allowedImports: target.imports.map((entry) => entry.source),
        complaint,
        componentName: name,
        ...insertPayload(selection),
        ...panelReferencePayload(reference),
        ...(override ? { componentFile: override } : {}),
        ...optionsResult.payload,
      })) {
        if (runIdRef.current !== runId) return;
        if (event.type === 'version') {
          const impl = await prepareVersion(target, event.version);
          if (runIdRef.current !== runId) return;
          if (!impl) {
            setRenderError('One version failed to render and was skipped.');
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
          applyVersion(currentVersion(next));
        } else if (event.type === 'done') {
          commit({ type: 'done', jobId: event.jobId, dropped: event.dropped });
        }
      }
    } catch (error) {
      if (runIdRef.current !== runId) return;
      commit({ type: 'streamError', error: errorMessage(error, serverUrl) });
    }
  }, [
    applyVersion,
    canSend,
    commit,
    complaint,
    fileOverride,
    metroOrigin,
    name,
    optionsResult,
    prepareVersion,
    reference,
    selection,
    serverUrl,
  ]);

  const searchOpenUiEntries = useCallback(
    async (input: OpenUiSearchInput): Promise<OpenUiSearchEntry[]> => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        return await searchOpenUi(serverUrl, input, fetch, token ?? undefined);
      } catch (error) {
        throw new Error(errorMessage(error, serverUrl));
      }
    },
    [metroOrigin, serverUrl],
  );

  const chooseOpenUiEntry = useCallback((entry: OpenUiSearchEntry) => {
    const takenNames = [metaRef.current.name, ...metaRef.current.imports.flatMap((item) => Object.keys(item.module))];
    dispatchForm({ type: 'chooseOpenUi', entry, takenNames });
    setBrowsingOpenUi(false);
    setBrowsingReusables(false);
    setBrowsingLuce(false);
  }, []);

  const searchReusablesEntries = useCallback(
    async (input: ReusablesSearchInput): Promise<ReusablesSearchEntry[]> => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        return await searchReusables(serverUrl, input, fetch, token ?? undefined);
      } catch (error) {
        throw new Error(errorMessage(error, serverUrl));
      }
    },
    [metroOrigin, serverUrl],
  );

  const chooseReusablesEntry = useCallback(
    (entry: ReusablesSearchEntry) => {
      const takenNames = [metaRef.current.name, ...metaRef.current.imports.flatMap((item) => Object.keys(item.module))];
      dispatchForm({ type: 'chooseReusables', entry, takenNames });
      setBrowsingOpenUi(false);
      setBrowsingReusables(false);
      setBrowsingLuce(false);
    },
    [],
  );

  const searchLuceEntries = useCallback(
    async (input: LuceSearchInput): Promise<LuceSearchEntry[]> => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        return await searchLuce(serverUrl, input, fetch, token ?? undefined);
      } catch (error) {
        throw new Error(errorMessage(error, serverUrl));
      }
    },
    [metroOrigin, serverUrl],
  );

  const chooseLuceEntry = useCallback((entry: LuceSearchEntry) => {
    const takenNames = [metaRef.current.name, ...metaRef.current.imports.flatMap((item) => Object.keys(item.module))];
    dispatchForm({ type: 'chooseLuce', entry, takenNames });
    setBrowsingOpenUi(false);
    setBrowsingReusables(false);
    setBrowsingLuce(false);
  }, []);

  const toggleOpenUi = useCallback(() => {
    setBrowsingOpenUi((open) => !open);
    setBrowsingReusables(false);
    setBrowsingLuce(false);
    setReferenceSheet(null);
  }, []);

  const toggleReusables = useCallback(() => {
    setBrowsingReusables((open) => !open);
    setBrowsingOpenUi(false);
    setBrowsingLuce(false);
    setReferenceSheet(null);
  }, []);

  const toggleLuce = useCallback(() => {
    setBrowsingLuce((open) => !open);
    setBrowsingOpenUi(false);
    setBrowsingReusables(false);
    setReferenceSheet(null);
  }, []);

  const changeReferenceSheet = useCallback((sheet: PanelReferenceSheet | null) => {
    setReferenceSheet(sheet);
    if (!sheet) return;
    setBrowsingOpenUi(false);
    setBrowsingReusables(false);
    setBrowsingLuce(false);
  }, []);

  const move = useCallback(
    (delta: number) => {
      applyVersion(currentVersion(commit({ type: 'move', delta })));
    },
    [applyVersion, commit],
  );

  const discard = useCallback(() => {
    runIdRef.current += 1;
    implsRef.current = new Map();
    resetComponent(metaRef.current.id);
    setRenderError(null);
    commit({ type: 'discard' });
  }, [commit]);

  const keep = useCallback(async () => {
    const state = stateRef.current;
    const version = currentVersion(state);
    if (!state.jobId || !version || state.status === 'keeping' || state.status === 'kept') return;
    commit({ type: 'keepStart' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await keepVersion(serverUrl, state.jobId, version.index, fetch, token ?? undefined);
      commit({
        type: 'keepDone',
        file: result.file,
        diff: result.diff,
        ...(result.files ? { files: result.files } : {}),
        ...(result.pullRequest ? { pullRequest: result.pullRequest } : {}),
      });
    } catch (error) {
      commit({ type: 'keepError', error: errorMessage(error, serverUrl) });
    }
  }, [commit, metroOrigin, serverUrl]);

  const chosen = currentVersion(preview);
  const readyCount = preview.versions.length;
  const previewing = streaming || readyCount > 0;
  const destination =
    chosen?.added?.relativeFile ?? insertDestination(nameValid ? name : DEFAULT_COMPONENT_NAME, meta.relativeFile, fileOverride);
  const error =
    preview.error ??
    renderError ??
    (name.length > 0 && !nameValid ? 'Use a capitalized name with letters and digits, like PromoBanner.' : null);
  const statusText = keeping
    ? `Writing ${destination} and ${meta.relativeFile}…`
    : streaming
      ? readyCount > 0
        ? `${readyCount} ready · waiting for more…`
        : `Asking for four ${name} components…`
      : preview.status === 'ready' && readyCount === 0
        ? 'No usable versions came back. Try again or change the description.'
        : '';

  if (kept && preview.kept) {
    const files = preview.kept.files ?? [preview.kept.file];
    return (
      <View style={styles.container} testID="insert-panel">
        <Text style={styles.keptTitle} testID="insert-kept">
          Kept {files.length} file{files.length === 1 ? '' : 's'}
        </Text>
        {files.map((file) => (
          <Text key={file} style={styles.path} numberOfLines={1}>
            {file}
          </Text>
        ))}
        {preview.kept.pullRequest && !preview.kept.pullRequest.ok ? (
          <Text style={styles.error}>{preview.kept.pullRequest.error}</Text>
        ) : null}
        <Pressable
          testID="insert-done"
          accessibilityRole="button"
          accessibilityLabel="Done"
          style={[styles.button, styles.primary]}
          onPress={onDismiss}
        >
          <Text style={styles.buttonText}>Done</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container} testID="insert-panel">
      <Text style={styles.title}>Add a component inside {meta.name}</Text>
      {!previewing ? (
        <>
          <TextInput
            testID="insert-name"
            style={styles.input}
            value={componentName}
            onChangeText={(value) => dispatchForm({ type: 'editName', value })}
            placeholder="Component name, like PromoBanner"
            placeholderTextColor="#9CA3AF"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TextInput
            testID="insert-description"
            style={styles.input}
            value={description}
            onChangeText={(value) => dispatchForm({ type: 'editDescription', value })}
            placeholder="Describe the new component…"
            placeholderTextColor="#9CA3AF"
            multiline
          />
          <ReferenceInputs
            testIDPrefix="insert"
            serverUrl={serverUrl}
            metroOrigin={metroOrigin}
            pickImage={pickImage}
            mobbinEnabled={mobbinEnabled}
            reference={reference}
            onReferenceChange={setReference}
            sheet={referenceSheet}
            onSheetChange={changeReferenceSheet}
          />
          {selection ? (
            <View style={styles.chip} testID="insert-selection-chip">
              <Text style={styles.chipText} numberOfLines={1}>
                {selectionChipLabel(selection)}
              </Text>
              <Pressable
                testID="insert-selection-remove"
                accessibilityRole="button"
                accessibilityLabel="Remove reference"
                hitSlop={8}
                onPress={() => dispatchForm({ type: 'clearSelection' })}
              >
                <Text style={styles.chipRemove}>×</Text>
              </Pressable>
            </View>
          ) : null}
          <Pressable
            testID="insert-openui-toggle"
            accessibilityRole="button"
            accessibilityLabel={browsingOpenUi ? 'Hide Open UI' : 'Browse Open UI'}
            style={[styles.button, styles.secondary]}
            onPress={toggleOpenUi}
          >
            <Text style={styles.buttonText}>{browsingOpenUi ? 'Hide Open UI' : 'Browse Open UI'}</Text>
          </Pressable>
          {browsingOpenUi ? <OpenUiSearch onSearch={searchOpenUiEntries} onChoose={chooseOpenUiEntry} /> : null}
          <Pressable
            testID="insert-reusables-toggle"
            accessibilityRole="button"
            accessibilityLabel={browsingReusables ? 'Hide Reusables' : 'Browse Reusables'}
            style={[styles.button, styles.secondary]}
            onPress={toggleReusables}
          >
            <Text style={styles.buttonText}>{browsingReusables ? 'Hide Reusables' : 'Browse Reusables'}</Text>
          </Pressable>
          {browsingReusables ? (
            <ReusablesSearch onSearch={searchReusablesEntries} onChoose={chooseReusablesEntry} />
          ) : null}
          <Pressable
            testID="insert-luce-toggle"
            accessibilityRole="button"
            accessibilityLabel={browsingLuce ? 'Hide Luce' : 'Browse Luce'}
            style={[styles.button, styles.secondary]}
            onPress={toggleLuce}
          >
            <Text style={styles.buttonText}>{browsingLuce ? 'Hide Luce' : 'Browse Luce'}</Text>
          </Pressable>
          {browsingLuce ? <LuceSearch onSearch={searchLuceEntries} onChoose={chooseLuceEntry} /> : null}
          <View style={styles.row} accessibilityRole="radiogroup">
            {PLACEMENT_CHOICES.map((choice) => {
              const chosen = options.placement === choice.placement;
              return (
                <Pressable
                  key={choice.placement}
                  testID={`insert-placement-${choice.placement}`}
                  accessibilityRole="radio"
                  accessibilityLabel={choice.label}
                  accessibilityState={{ selected: chosen }}
                  style={[styles.placementChip, chosen && styles.placementChipChosen]}
                  onPress={() => setOptions((current) => ({ ...current, placement: choice.placement }))}
                >
                  <Text style={styles.placementText}>{choice.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            testID="insert-props"
            style={styles.input}
            value={options.propsText}
            onChangeText={(propsText) => setOptions((current) => ({ ...current, propsText }))}
            placeholder="Props (optional), one name=value per line, like label=Today"
            placeholderTextColor="#9CA3AF"
            autoCapitalize="none"
            autoCorrect={false}
            multiline
          />
          {!optionsResult.ok ? (
            <Text style={styles.error} testID="insert-props-error">
              {optionsResult.error}
            </Text>
          ) : null}
          <TextInput
            testID="insert-file"
            style={styles.input}
            value={fileOverride}
            onChangeText={setFileOverride}
            placeholder={`File (optional): ${insertDestination(nameValid ? name : DEFAULT_COMPONENT_NAME, meta.relativeFile)}`}
            placeholderTextColor="#9CA3AF"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </>
      ) : null}
      <Text style={styles.path} testID="insert-destination" numberOfLines={1}>
        Writes {destination}
      </Text>
      {statusText ? (
        <Text style={styles.status} testID="insert-status">
          {statusText}
        </Text>
      ) : null}
      {error ? (
        <Text style={styles.error} testID="insert-error">
          {error}
        </Text>
      ) : null}
      {!previewing ? (
        <View style={styles.row}>
          <Pressable
            testID="insert-cancel"
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            style={[styles.button, styles.secondary]}
            onPress={onDismiss}
          >
            <Text style={styles.buttonText}>Cancel</Text>
          </Pressable>
          <Pressable
            testID="insert-send"
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
            style={[styles.button, styles.primary, !canSend && styles.disabled]}
            disabled={!canSend}
            onPress={() => {
              void send();
            }}
          >
            <Text style={styles.buttonText}>Send</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.row}>
            <Pressable
              testID="insert-prev"
              accessibilityRole="button"
              accessibilityLabel="Previous version"
              style={[styles.arrow, readyCount < 2 && styles.disabled]}
              disabled={readyCount < 2 || keeping}
              onPress={() => move(-1)}
            >
              <Text style={styles.arrowText}>‹</Text>
            </Pressable>
            <Text testID="insert-label" style={styles.label} numberOfLines={1}>
              {readyCount > 0 ? stripLabel(preview) : 'Waiting for the first version…'}
            </Text>
            <Pressable
              testID="insert-next"
              accessibilityRole="button"
              accessibilityLabel="Next version"
              style={[styles.arrow, readyCount < 2 && styles.disabled]}
              disabled={readyCount < 2 || keeping}
              onPress={() => move(1)}
            >
              <Text style={styles.arrowText}>›</Text>
            </Pressable>
          </View>
          <View style={styles.row}>
            <Pressable
              testID="insert-discard"
              accessibilityRole="button"
              accessibilityLabel="Discard"
              style={[styles.button, styles.secondary, keeping && styles.disabled]}
              disabled={keeping}
              onPress={discard}
            >
              <Text style={styles.buttonText}>Discard</Text>
            </Pressable>
            <Pressable
              testID="insert-keep"
              accessibilityRole="button"
              accessibilityLabel="Keep"
              style={[styles.button, styles.primary, (keeping || readyCount === 0) && styles.disabled]}
              disabled={keeping || readyCount === 0}
              onPress={() => {
                void keep();
              }}
            >
              {keeping ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.buttonText}>Keep</Text>}
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 6,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  input: {
    minHeight: ROW_HEIGHT,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    fontSize: 14,
    color: '#111827',
  },
  path: {
    color: '#A7F3D0',
    fontSize: 12,
    fontFamily: 'Menlo',
  },
  status: {
    color: '#D1D5DB',
    fontSize: 12,
  },
  error: {
    color: '#FCA5A5',
    fontSize: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  button: {
    flex: 1,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  primary: {
    backgroundColor: '#FF5A1F',
  },
  secondary: {
    backgroundColor: '#374151',
  },
  disabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  arrow: {
    width: 56,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  arrowText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '700',
    lineHeight: 32,
  },
  label: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: '#1F2937',
  },
  chipText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  placementChip: {
    flex: 1,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: '#1F2937',
  },
  placementChipChosen: {
    backgroundColor: '#FF5A1F',
  },
  placementText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  chipRemove: {
    color: '#D1D5DB',
    fontSize: 18,
    fontWeight: '700',
  },
  keptTitle: {
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
});
