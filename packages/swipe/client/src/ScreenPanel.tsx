import { Component, useCallback, useEffect, useReducer, useRef, useState, type ComponentType, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { keptAnnouncement, useAnnounce, usePreviewAnnouncements } from './announce';
import { silenceRenderErrorDialog } from './errorDialog';
import { Icon } from './Icon';
import { keptScreenFrom, keptScreenStore, type KeptScreen } from './keptScreen';
import { topSafeInset } from './menuHooks';
import { useModalSheet } from './modalSheet';
import { monoFont } from './monoFont';
import { OpenUiSearch } from './OpenUiSearch';
import { searchOpenUi, type OpenUiSearchEntry, type OpenUiSearchInput } from './openUiClient';
import { openUiChipLabel } from './openUiPanel';
import { panelReferencePayload, type PanelReference, type PanelReferenceSheet } from './panelReference';
import { noVersionsText } from './noVersions';
import { errorMessage } from './panelText';
import {
  currentVersion,
  initialState,
  previewReducer,
  stripLabel,
  type PreviewAction,
  type PreviewState,
} from './previewState';
import { fetchSwipeToken, keepVersion, type KeepResult, type VersionPayload } from './redesignClient';
import {
  SCREEN_FORM_GAP,
  SCREEN_FORM_HEADER_HEIGHT,
  SCREEN_FORM_PADDING,
  SCREEN_FORM_TITLE_SIZE,
  SCREEN_FORM_TOP,
  bottomPanelMaxHeight,
  screenFormMaxHeight,
} from './redesignPanelLayout';
import { panelStyles } from './redesignPanelStyles';
import { ReferenceInputs, useMobbinEnabled, type PickImage } from './ReferenceInputs';
import { baseModules } from './runtimeModules';
import {
  evaluateScreenVersion,
  isRouteSlug,
  routerFrom,
  screenKeepNote,
  screenLinkText,
  screenRoutePath,
  streamScreen,
} from './screenClient';
import {
  SCREEN_OPENUI_TOGGLE,
  initialScreenForm,
  screenFormReducer,
  screenNoteOpen,
  screenOpenUiPayload,
} from './screenForm';
import { isAccessibilityText, linesAtScale } from './textScale';
import type { SwipeImpl, SwipeMeta } from './types';
import { useBackButton } from './useBackButton';
import { useKeyboardHeight } from './useKeyboardHeight';
import { useScrollWhenTall } from './useScrollWhenTall';

type ScreenPanelProps = {
  layoutMeta: SwipeMeta | null;
  serverUrl: string;
  metroOrigin: string | null;
  kept: KeptScreen | null;
  onDismiss: () => void;
  onKeptChange?: (kept: boolean) => void;
  pickImage?: PickImage;
};

const DEFAULT_ROUTE = 'new-screen';
const PANEL = '#111827';
const ROW_HEIGHT = 44;
const ICON_SIZE = 20;
const ACCENT = '#FF5A1F';
const ICON_IDLE = '#D1D5DB';

type BoundaryProps = { onError: () => void; children: ReactNode };
type BoundaryState = { failed: boolean };

class ScreenBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function ScreenPanel({
  layoutMeta,
  serverUrl,
  metroOrigin,
  kept,
  onDismiss,
  onKeptChange,
  pickImage,
}: ScreenPanelProps) {
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const wrapped = isAccessibilityText(fontScale);
  const wrappedLines = linesAtScale(1, fontScale);
  const [route, setRoute] = useState(DEFAULT_ROUTE);
  const [form, dispatchForm] = useReducer(screenFormReducer, initialScreenForm);
  const { prompt, selection } = form;
  const [browsingOpenUi, setBrowsingOpenUi] = useState(false);
  const [reference, setReference] = useState<PanelReference | null>(null);
  const [referenceSheet, setReferenceSheet] = useState<PanelReferenceSheet | null>(null);
  const mobbinEnabled = useMobbinEnabled(serverUrl, metroOrigin);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const [diffOpen, setDiffOpen] = useState(false);
  const [noteToggled, setNoteToggled] = useState<boolean | null>(null);
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  const formMaxHeight = screenFormMaxHeight(windowHeight, useKeyboardHeight(), fontScale);
  const { scrollProps } = useScrollWhenTall(formMaxHeight);
  const bottomPanel = { maxHeight: bottomPanelMaxHeight(windowHeight, topSafeInset()) };
  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const runIdRef = useRef(0);
  const screensRef = useRef<Map<number, ComponentType>>(new Map());
  const layoutMetaRef = useRef(layoutMeta);
  layoutMetaRef.current = layoutMeta;
  const onKeptChangeRef = useRef(onKeptChange);
  onKeptChangeRef.current = onKeptChange;

  const isKept = kept !== null;
  useEffect(() => {
    onKeptChangeRef.current?.(isKept);
  }, [isKept]);
  useEffect(
    () => () => {
      runIdRef.current += 1;
      onKeptChangeRef.current?.(false);
    },
    [],
  );

  const commit = useCallback((action: PreviewAction): PreviewState => {
    const next = previewReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch(action);
    return next;
  }, []);

  const slug = route.trim();
  const description = prompt.trim();
  const slugValid = isRouteSlug(slug);
  const streaming = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const canSend = slugValid && description.length > 0 && !streaming && !keeping;

  const send = useCallback(async () => {
    if (!canSend) return;
    const runId = ++runIdRef.current;
    screensRef.current = new Map();
    setFailed(new Set());
    setRenderError(null);
    commit({ type: 'start' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      for await (const event of streamScreen({
        serverUrl,
        ...(token ? { token } : {}),
        prompt: description,
        route: slug,
        ...panelReferencePayload(reference),
        ...screenOpenUiPayload(selection),
      })) {
        if (runIdRef.current !== runId) return;
        if (event.type === 'version') {
          let screen: SwipeImpl;
          try {
            screen = evaluateScreenVersion(layoutMetaRef.current, event.version, baseModules);
          } catch (error) {
            console.warn('[swipe] screen failed to evaluate:', (error as Error).message);
            setRenderError('One screen failed to load and was skipped.');
            commit({ type: 'drop' });
            continue;
          }
          screensRef.current.set(event.version.index, screen as ComponentType);
          commit({ type: 'version', jobId: event.jobId, version: event.version, dropped: event.dropped });
        } else if (event.type === 'done') {
          commit({ type: 'done', jobId: event.jobId, dropped: event.dropped, failureReason: event.failureReason });
        }
      }
    } catch (error) {
      if (runIdRef.current !== runId) return;
      commit({ type: 'streamError', error: errorMessage(error, serverUrl) });
    }
  }, [canSend, commit, description, metroOrigin, reference, selection, serverUrl, slug]);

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
    dispatchForm({ type: 'chooseOpenUi', entry });
    setBrowsingOpenUi(false);
  }, []);

  const toggleOpenUi = useCallback(() => {
    setBrowsingOpenUi((open) => !open);
    setReferenceSheet(null);
  }, []);

  const changeReferenceSheet = useCallback((sheet: PanelReferenceSheet | null) => {
    setReferenceSheet(sheet);
    if (sheet) setBrowsingOpenUi(false);
  }, []);

  const move = useCallback((delta: number) => commit({ type: 'move', delta }), [commit]);

  const discard = useCallback(() => {
    runIdRef.current += 1;
    screensRef.current = new Map();
    setFailed(new Set());
    setRenderError(null);
    commit({ type: 'discard' });
  }, [commit]);

  const keep = useCallback(async () => {
    const state = stateRef.current;
    const version = currentVersion(state);
    if (!state.jobId || !version || state.status === 'keeping') return;
    commit({ type: 'keepStart' });
    let result: KeepResult;
    try {
      const token = await fetchSwipeToken(metroOrigin);
      result = await keepVersion(serverUrl, state.jobId, version.index, fetch, token ?? undefined);
    } catch (error) {
      commit({ type: 'keepError', error: errorMessage(error, serverUrl) });
      return;
    }
    // Recorded even when this panel has already unmounted: the panel that
    // mounts after Expo Router's remount shows the kept card from the store.
    keptScreenStore.record(keptScreenFrom({ route: slug, layoutMeta: layoutMetaRef.current, result }));
    discard();
  }, [commit, discard, metroOrigin, serverUrl, slug]);

  const markFailed = useCallback((index: number) => {
    setFailed((previous) => new Set(previous).add(index));
  }, []);

  const chosen: VersionPayload | null = currentVersion(preview);
  const modal = useModalSheet(!kept || diffOpen);
  usePreviewAnnouncements(preview, 'screens');
  useAnnounce(renderError);
  useAnnounce(kept ? keptAnnouncement(kept.result) : null);
  const readyCount = preview.versions.length;
  const previewing = (streaming || keeping || readyCount > 0) && !isKept;

  useEffect(() => {
    if (!previewing) return undefined;
    return silenceRenderErrorDialog();
  }, [previewing]);

  useBackButton(() => {
    if (kept && diffOpen) setDiffOpen(false);
    else if (kept) onDismiss();
    else if (keeping) return;
    else if (previewing) discard();
    else if (referenceSheet) setReferenceSheet(null);
    else if (browsingOpenUi) setBrowsingOpenUi(false);
    else onDismiss();
  });

  if (kept) {
    const router = routerFrom(layoutMeta);
    const routePath = screenRoutePath(kept.route);
    const linkText = screenLinkText(kept.result.link);
    return (
      <View style={[styles.keptChrome, bottomPanel]} testID="screen-panel" {...modal}>
        {diffOpen ? (
          <View style={styles.diffSheet} testID="screen-diff">
            <ScrollView style={styles.diffScroll}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <Text style={styles.diffText}>{kept.result.diff || '(no diff)'}</Text>
              </ScrollView>
            </ScrollView>
          </View>
        ) : null}
        <View style={[styles.card, styles.keptCard]} testID="screen-kept">
          <ScrollView
            style={styles.scrollingText}
            contentContainerStyle={styles.formRows}
            alwaysBounceVertical={false}
            testID="screen-kept-text"
          >
            <Text style={styles.keptTitle} numberOfLines={wrappedLines}>
              Kept {kept.result.file}
            </Text>
            {linkText ? (
              <Text style={kept.result.link?.ok ? styles.path : styles.status} testID="screen-link">
                {linkText}
              </Text>
            ) : null}
            {router ? null : (
              <Text style={styles.path} testID="screen-route-path">
                Open {routePath} in the app
              </Text>
            )}
            {kept.result.pullRequest && !kept.result.pullRequest.ok ? (
              <Text style={styles.error}>{kept.result.pullRequest.error}</Text>
            ) : null}
          </ScrollView>
          {router ? (
            <View style={[styles.row, wrapped && panelStyles.wrappedRow]}>
              <Pressable
                testID="screen-open"
                accessibilityRole="button"
                accessibilityLabel={`Open ${routePath}`}
                style={[styles.button, wrapped && panelStyles.wrappedButton, styles.primary]}
                onPress={() => {
                  onDismiss();
                  router.push(routePath);
                }}
              >
                <Text style={styles.buttonText} numberOfLines={wrappedLines}>
                  Open {routePath}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <View style={[styles.row, wrapped && panelStyles.wrappedRow]}>
            <Pressable
              testID="screen-view-diff"
              accessibilityRole="button"
              accessibilityLabel={diffOpen ? 'Hide diff' : 'View diff'}
              style={[styles.button, wrapped && panelStyles.wrappedButton, styles.secondary]}
              onPress={() => setDiffOpen((open) => !open)}
            >
              <Text style={styles.buttonText}>{diffOpen ? 'Hide diff' : 'View diff'}</Text>
            </Pressable>
            <Pressable
              testID="screen-close"
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={[styles.button, wrapped && panelStyles.wrappedButton, router ? styles.secondary : styles.primary]}
              onPress={onDismiss}
            >
              <Text style={styles.buttonText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  if (!previewing) {
    const error =
      preview.error ??
      renderError ??
      (slug.length > 0 && !slugValid ? 'Use lowercase letters, digits and dashes, like promo.' : null);
    const noteOpen = screenNoteOpen(layoutMeta, noteToggled);
    return (
      <View style={styles.formChrome} testID="screen-panel" {...modal}>
        <View style={styles.card} testID="screen-form">
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>
              New screen
            </Text>
            <Pressable
              testID="screen-options"
              accessibilityRole="button"
              accessibilityLabel="Options"
              accessibilityState={{ expanded: noteOpen }}
              hitSlop={6}
              style={[styles.headerButton, noteOpen && styles.headerButtonActive]}
              onPress={() => setNoteToggled(!noteOpen)}
            >
              <Icon name="more" size={18} color="#FFFFFF" />
            </Pressable>
            <Pressable
              testID="screen-cancel"
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              hitSlop={6}
              style={styles.headerButton}
              onPress={onDismiss}
            >
              <Icon name="close" size={18} color="#FFFFFF" />
            </Pressable>
          </View>
          <ScrollView
            testID="screen-form-content"
            style={[styles.formContent, { maxHeight: formMaxHeight }]}
            contentContainerStyle={styles.formRows}
            {...scrollProps}
          >
            <View style={styles.routeRow}>
              <Text style={styles.routePrefix}>/</Text>
              <TextInput
                testID="screen-route"
                accessibilityLabel="Screen route"
                style={[styles.input, styles.routeInput]}
                value={route}
                onChangeText={setRoute}
                placeholder={DEFAULT_ROUTE}
                placeholderTextColor="#6B7280"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            <View style={styles.composer}>
              <TextInput
                testID="screen-prompt"
                accessibilityLabel="Describe the new screen"
                style={[styles.input, styles.promptInput]}
                value={prompt}
                onChangeText={(value) => dispatchForm({ type: 'editPrompt', value })}
                placeholder="Describe the new screen…"
                placeholderTextColor="#6B7280"
                multiline
              />
              <Pressable
                testID="screen-send"
                accessibilityRole="button"
                accessibilityLabel="Send"
                accessibilityState={{ disabled: !canSend }}
                style={[styles.sendButton, !canSend && styles.disabled]}
                disabled={!canSend}
                onPress={() => {
                  void send();
                }}
              >
                <Icon name="send" size={20} color="#FFFFFF" />
              </Pressable>
            </View>
            <ReferenceInputs
              testIDPrefix="screen"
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
              <View style={styles.chip} testID="screen-selection-chip">
                <Text style={styles.chipText} numberOfLines={1}>
                  {openUiChipLabel(selection)}
                </Text>
                <Pressable
                  testID="screen-selection-remove"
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
              <Pressable
                testID={SCREEN_OPENUI_TOGGLE.testID}
                accessibilityRole="button"
                accessibilityLabel={SCREEN_OPENUI_TOGGLE.label}
                accessibilityState={{ expanded: browsingOpenUi }}
                style={[styles.iconButton, browsingOpenUi && styles.iconButtonActive]}
                onPress={toggleOpenUi}
              >
                <Icon name={SCREEN_OPENUI_TOGGLE.icon} size={ICON_SIZE} color={browsingOpenUi ? '#FFFFFF' : ICON_IDLE} />
              </Pressable>
            </View>
            {browsingOpenUi ? <OpenUiSearch onSearch={searchOpenUiEntries} onChoose={chooseOpenUiEntry} /> : null}
            {noteOpen ? (
              <Text style={styles.note} testID="screen-note" numberOfLines={linesAtScale(2, fontScale)}>
                {screenKeepNote(layoutMeta, slug)}
              </Text>
            ) : null}
            {preview.status === 'ready' && readyCount === 0 ? (
              <Text style={styles.status} testID="screen-status">
                {noVersionsText('screens', preview)}
              </Text>
            ) : null}
            {error ? (
              <Text style={styles.error} testID="screen-error">
                {error}
              </Text>
            ) : null}
          </ScrollView>
        </View>
      </View>
    );
  }

  const Screen = chosen ? screensRef.current.get(chosen.index) : undefined;
  const chosenFailed = chosen ? failed.has(chosen.index) : false;
  const error = preview.error ?? renderError;
  const statusText = keeping
    ? `Writing the ${screenRoutePath(slug)} route…`
    : streaming
      ? readyCount > 0
        ? `${readyCount} ready · waiting for more…`
        : `Asking for four ${screenRoutePath(slug)} screens…`
      : '';

  return (
    <View style={styles.previewRoot} testID="screen-panel" {...modal}>
      <View style={styles.screen} testID="screen-preview">
        {chosen && Screen && !chosenFailed ? (
          <ScreenBoundary key={chosen.index} onError={() => markFailed(chosen.index)}>
            <Screen />
          </ScreenBoundary>
        ) : (
          <View style={styles.placeholder}>
            {chosenFailed ? (
              <Text style={styles.placeholderText}>This screen failed to render. Swipe to another version.</Text>
            ) : (
              <ActivityIndicator size="large" color="#FF5A1F" />
            )}
          </View>
        )}
      </View>
      <View style={[styles.bottomChrome, bottomPanel]}>
        {statusText || error ? (
          <ScrollView
            style={[styles.scrollingText, styles.statusCard]}
            contentContainerStyle={styles.statusRows}
            alwaysBounceVertical={false}
          >
            {statusText ? (
              <Text style={styles.status} testID="screen-status">
                {statusText}
              </Text>
            ) : null}
            {error ? (
              <Text style={styles.error} testID="screen-error">
                {error}
              </Text>
            ) : null}
          </ScrollView>
        ) : null}
        <View style={styles.card} testID="screen-strip">
          <View style={styles.row}>
            <Pressable
              testID="screen-prev"
              accessibilityRole="button"
              accessibilityLabel="Previous version"
              style={[styles.arrow, readyCount < 2 && styles.disabled]}
              disabled={readyCount < 2 || keeping}
              onPress={() => move(-1)}
            >
              <Text allowFontScaling={false} style={styles.arrowText}>‹</Text>
            </Pressable>
            <Text testID="screen-label" style={styles.label} numberOfLines={wrappedLines}>
              {readyCount > 0 ? stripLabel(preview) : 'Waiting for the first version…'}
            </Text>
            <Pressable
              testID="screen-next"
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
              testID="screen-discard"
              accessibilityRole="button"
              accessibilityLabel="Discard"
              style={[styles.button, wrapped && panelStyles.wrappedButton, styles.secondary, keeping && styles.disabled]}
              disabled={keeping}
              onPress={discard}
            >
              <Text style={styles.buttonText}>Discard</Text>
            </Pressable>
            <Pressable
              testID="screen-keep"
              accessibilityRole="button"
              accessibilityLabel="Keep"
              accessibilityState={{ busy: keeping }}
              style={[styles.button, wrapped && panelStyles.wrappedButton, styles.primary, (keeping || !Screen || chosenFailed) && styles.disabled]}
              disabled={keeping || !Screen || chosenFailed}
              onPress={() => {
                void keep();
              }}
            >
              {keeping ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.buttonText}>Keep</Text>}
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  previewRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 30,
  },
  screen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
  },
  placeholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  placeholderText: {
    color: '#374151',
    fontSize: 14,
    textAlign: 'center',
  },
  formChrome: {
    position: 'absolute',
    top: SCREEN_FORM_TOP,
    left: 10,
    right: 10,
    zIndex: 30,
  },
  keptChrome: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 24,
    zIndex: 30,
    gap: 6,
  },
  bottomChrome: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 24,
    gap: 6,
  },
  card: {
    padding: SCREEN_FORM_PADDING,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: SCREEN_FORM_GAP,
  },
  keptCard: {
    flexShrink: 1,
  },
  scrollingText: {
    flexGrow: 0,
  },
  statusCard: {
    borderRadius: 16,
    backgroundColor: PANEL,
  },
  statusRows: {
    padding: SCREEN_FORM_PADDING,
    gap: SCREEN_FORM_GAP,
  },
  formContent: {
    flexGrow: 0,
  },
  formRows: {
    gap: SCREEN_FORM_GAP,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: SCREEN_FORM_TITLE_SIZE,
    fontWeight: '800',
  },
  headerButton: {
    width: SCREEN_FORM_HEADER_HEIGHT,
    height: SCREEN_FORM_HEADER_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: '#1F2937',
  },
  headerButtonActive: {
    backgroundColor: '#374151',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  promptInput: {
    flex: 1,
  },
  sendButton: {
    width: ROW_HEIGHT,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: ROW_HEIGHT / 2,
    backgroundColor: '#FF5A1F',
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  routePrefix: {
    color: '#A7F3D0',
    fontSize: 18,
    fontWeight: '800',
  },
  routeInput: {
    flex: 1,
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
  note: {
    color: '#9CA3AF',
    fontSize: 12,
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
  button: {
    flex: 1,
    minHeight: ROW_HEIGHT,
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
  keptTitle: {
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
  diffSheet: {
    flexShrink: 1,
    maxHeight: 360,
    borderRadius: 16,
    backgroundColor: '#0B1220',
    padding: 12,
  },
  diffScroll: {
    flexGrow: 0,
  },
  diffText: {
    color: '#E5E7EB',
    fontSize: 11,
    lineHeight: 16,
    fontFamily: monoFont(),
  },
});
