import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAnnounce, usePreviewAnnouncements } from './announce';
import { Icon } from './Icon';
import { insertDestination, isComponentName, streamInsert } from './insertClient';
import {
  INSERT_SOURCES,
  PLACEMENT_ICON_CHOICES,
  filePlaceholder,
  insertTitle,
  optionsInitiallyOpen,
  toggleSource,
  type InsertSource,
} from './insertPanelLayout';
import { LuceSearch } from './LuceSearch';
import { searchLuce, type LuceSearchEntry, type LuceSearchInput } from './luceClient';
import { monoFont } from './monoFont';
import { OpenUiSearch } from './OpenUiSearch';
import { searchOpenUi, type OpenUiSearchEntry, type OpenUiSearchInput } from './openUiClient';
import {
  DEFAULT_COMPONENT_NAME,
  initialInsertForm,
  initialInsertOptions,
  insertFormReducer,
  insertOptionsPayload,
  insertPayload,
  selectionChipLabel,
} from './openUiPanel';
import { panelReferencePayload, type PanelReference, type PanelReferenceSheet } from './panelReference';
import { noVersionsText } from './noVersions';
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
import { panelStyles } from './redesignPanelStyles';
import { resetComponent, swapComponent } from './registry';
import { isAccessibilityText, linesAtScale } from './textScale';
import type { SwipeImpl, SwipeMeta } from './types';
import { useFontScale } from './useFontScale';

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
const CHIP_HEIGHT = 36;
const CLOSE_SIZE = 32;
const ICON_SIZE = 20;
const ACCENT = '#FF5A1F';
const ICON_IDLE = '#D1D5DB';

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
  const fontScale = useFontScale();
  const wrapped = isAccessibilityText(fontScale);
  const wrappedLines = linesAtScale(1, fontScale);
  const [form, dispatchForm] = useReducer(insertFormReducer, initialInsertForm);
  const { componentName, description, selection } = form;
  const [browsing, setBrowsing] = useState<InsertSource | null>(null);
  const [reference, setReference] = useState<PanelReference | null>(null);
  const [referenceSheet, setReferenceSheet] = useState<PanelReferenceSheet | null>(null);
  const [fileOverride, setFileOverride] = useState('');
  const [options, setOptions] = useState(initialInsertOptions);
  const [optionsOpen, setOptionsOpen] = useState(() => optionsInitiallyOpen(initialInsertOptions.propsText, ''));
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
          commit({ type: 'done', jobId: event.jobId, dropped: event.dropped, failureReason: event.failureReason });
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
    setBrowsing(null);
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
      setBrowsing(null);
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
    setBrowsing(null);
  }, []);

  const toggleBrowsing = useCallback((source: InsertSource) => {
    setBrowsing((current) => toggleSource(current, source));
    setReferenceSheet(null);
  }, []);

  const changeReferenceSheet = useCallback((sheet: PanelReferenceSheet | null) => {
    setReferenceSheet(sheet);
    if (!sheet) return;
    setBrowsing(null);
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
  usePreviewAnnouncements(preview, 'versions');
  useAnnounce(renderError);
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
        ? noVersionsText('versions', preview)
        : '';

  if (kept && preview.kept) {
    const files = preview.kept.files ?? [preview.kept.file];
    return (
      <View style={styles.container} testID="insert-panel">
        <Text style={styles.keptTitle} testID="insert-kept">
          Kept {files.length} file{files.length === 1 ? '' : 's'}
        </Text>
        {files.map((file) => (
          <Text key={file} style={styles.path} numberOfLines={wrappedLines}>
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
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={wrappedLines}>
          {insertTitle(meta.name)}
        </Text>
        {!previewing ? (
          <Pressable
            testID="insert-cancel"
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            hitSlop={6}
            style={styles.close}
            onPress={onDismiss}
          >
            <Icon name="close" size={16} color={ICON_IDLE} />
          </Pressable>
        ) : null}
      </View>
      {!previewing ? (
        <>
          <TextInput
            testID="insert-description"
            accessibilityLabel="Describe the new component"
            style={styles.input}
            value={description}
            onChangeText={(value) => dispatchForm({ type: 'editDescription', value })}
            placeholder="Describe the new component…"
            placeholderTextColor="#6B7280"
            multiline
          />
          <TextInput
            testID="insert-name"
            accessibilityLabel="Component name"
            style={styles.nameInput}
            value={componentName}
            onChangeText={(value) => dispatchForm({ type: 'editName', value })}
            placeholder="Component name, like PromoBanner"
            placeholderTextColor="#9CA3AF"
            autoCapitalize="none"
            autoCorrect={false}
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
                style={styles.chipRemoveButton}
                onPress={() => dispatchForm({ type: 'clearSelection' })}
              >
                <Text allowFontScaling={false} style={styles.chipRemove}>×</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.row}>
            {INSERT_SOURCES.map(({ source, icon, label, testID }) => {
              const open = browsing === source;
              return (
                <Pressable
                  key={source}
                  testID={testID}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ expanded: open }}
                  style={[styles.iconButton, open && styles.iconButtonActive]}
                  onPress={() => toggleBrowsing(source)}
                >
                  <Icon name={icon} size={ICON_SIZE} color={open ? '#FFFFFF' : ICON_IDLE} />
                </Pressable>
              );
            })}
            <View style={styles.spacer} />
            <Pressable
              testID="insert-options"
              accessibilityRole="button"
              accessibilityLabel="Options"
              accessibilityState={{ expanded: optionsOpen }}
              style={[styles.iconButton, optionsOpen && styles.iconButtonActive]}
              onPress={() => setOptionsOpen((open) => !open)}
            >
              <Icon name="sliders" size={ICON_SIZE} color={optionsOpen ? '#FFFFFF' : ICON_IDLE} />
            </Pressable>
          </View>
          {browsing === 'openui' ? <OpenUiSearch onSearch={searchOpenUiEntries} onChoose={chooseOpenUiEntry} /> : null}
          {browsing === 'reusables' ? (
            <ReusablesSearch onSearch={searchReusablesEntries} onChoose={chooseReusablesEntry} />
          ) : null}
          {browsing === 'luce' ? <LuceSearch onSearch={searchLuceEntries} onChoose={chooseLuceEntry} /> : null}
          {optionsOpen ? (
            <>
              <TextInput
                testID="insert-props"
                accessibilityLabel="Props, one name=value per line"
                style={styles.input}
                value={options.propsText}
                onChangeText={(propsText) => setOptions((current) => ({ ...current, propsText }))}
                placeholder="Props, one name=value per line, like label=Today"
                placeholderTextColor="#6B7280"
                autoCapitalize="none"
                autoCorrect={false}
                multiline
              />
              <TextInput
                testID="insert-file"
                accessibilityLabel="File"
                style={[styles.input, styles.fileInput]}
                value={fileOverride}
                onChangeText={setFileOverride}
                placeholder={filePlaceholder(componentName, meta.relativeFile)}
                placeholderTextColor="#6B7280"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </>
          ) : null}
          {!optionsResult.ok ? (
            <Text style={styles.error} testID="insert-props-error">
              {optionsResult.error}
            </Text>
          ) : null}
        </>
      ) : (
        <Text style={styles.path} testID="insert-destination" numberOfLines={wrappedLines}>
          Writes {destination}
        </Text>
      )}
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
          <View style={styles.row} accessibilityRole="radiogroup">
            {PLACEMENT_ICON_CHOICES.map(({ placement, icon, label, testID }) => {
              const chosen = options.placement === placement;
              return (
                <Pressable
                  key={placement}
                  testID={testID}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: chosen }}
                  hitSlop={4}
                  style={[styles.placementChip, chosen && styles.iconButtonActive]}
                  onPress={() => setOptions((current) => ({ ...current, placement }))}
                >
                  <Icon name={icon} size={18} color={chosen ? '#FFFFFF' : ICON_IDLE} />
                </Pressable>
              );
            })}
          </View>
          <View style={styles.spacer} />
          <Pressable
            testID="insert-send"
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
            style={[styles.send, !canSend && styles.disabled]}
            disabled={!canSend}
            onPress={() => {
              void send();
            }}
          >
            <Icon name="send" size={ICON_SIZE} color="#FFFFFF" />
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
              <Text allowFontScaling={false} style={styles.arrowText}>‹</Text>
            </Pressable>
            <Text testID="insert-label" style={styles.label} numberOfLines={wrappedLines}>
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
              <Text allowFontScaling={false} style={styles.arrowText}>›</Text>
            </Pressable>
          </View>
          <View style={[styles.row, wrapped && panelStyles.wrappedRow]}>
            <Pressable
              testID="insert-discard"
              accessibilityRole="button"
              accessibilityLabel="Discard"
              style={[styles.button, wrapped && panelStyles.wrappedButton, styles.secondary, keeping && styles.disabled]}
              disabled={keeping}
              onPress={discard}
            >
              <Text style={styles.buttonText}>Discard</Text>
            </Pressable>
            <Pressable
              testID="insert-keep"
              accessibilityRole="button"
              accessibilityLabel="Keep"
              accessibilityState={{ busy: keeping }}
              style={[styles.button, wrapped && panelStyles.wrappedButton, styles.primary, (keeping || readyCount === 0) && styles.disabled]}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: CLOSE_SIZE,
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  close: {
    width: CLOSE_SIZE,
    height: CLOSE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CLOSE_SIZE / 2,
    backgroundColor: '#1F2937',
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
  nameInput: {
    minHeight: ROW_HEIGHT,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#1F2937',
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: monoFont(),
  },
  fileInput: {
    fontSize: 12,
    fontFamily: monoFont(),
  },
  path: {
    color: '#A7F3D0',
    fontSize: 12,
    fontFamily: monoFont(),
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
  spacer: {
    flex: 1,
  },
  iconButton: {
    width: ROW_HEIGHT,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: '#1F2937',
  },
  iconButtonActive: {
    borderColor: ACCENT,
    backgroundColor: '#374151',
  },
  send: {
    width: ROW_HEIGHT,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: ACCENT,
  },
  button: {
    flex: 1,
    minHeight: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  primary: {
    backgroundColor: ACCENT,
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
    textAlign: 'center',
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
    width: ROW_HEIGHT,
    height: CHIP_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CHIP_HEIGHT / 2,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: '#1F2937',
  },
  chipRemoveButton: {
    width: 28,
    height: 28,
    marginRight: -8,
    alignItems: 'center',
    justifyContent: 'center',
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
