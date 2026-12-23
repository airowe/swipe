import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Image,
  Keyboard,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import {
  buildAdjustChanges,
  initialAdjustValues,
  reorderList,
  type AdjustChange,
  type AdjustModel,
  type AdjustValues,
} from '../../shared/adjust';
import { APP_ACTION_LABELS, type AppAction } from '../../shared/app';
import { StyleControls } from './StyleControls';
import { fetchAdjustModel, keepAdjust, keepDelete, previewAdjust } from './adjustClient';
import {
  emptyChatSession,
  lastMessageId,
  lastRequest,
  recordRequest,
  sessionVersions,
  type ChatMessage,
  type ChatSession,
} from './chatSession';
import {
  aspectMatches,
  overlayBox,
  overlayClip,
  overlayShowing,
  type OverlayFrame,
} from './designOverlay';
import { Icon, type IconName } from './Icon';
import { InsertPanel } from './InsertPanel';
import { IMAGE_FOCUS_OPTIONS, withImageFocus, type ImageFocus } from './imageFocus';
import { INPUT_MODES, modeAfterTranscription, type InputMode } from './inputModes';
import { fetchLinkScreenshot, linkHost, parseLinkMessage } from './linkClient';
import { fetchMobbinImage, searchMobbin, type MobbinPlatform, type MobbinSearchScreen } from './mobbinClient';
import { MobbinSearch } from './MobbinSearch';
import { askOpenUiChip, askOpenUiPayload, askOpenUiReducer } from './askOpenUi';
import { searchOpenUi, type OpenUiSearchEntry, type OpenUiSearchInput } from './openUiClient';
import { OpenUiSearch } from './OpenUiSearch';
import type { OnDeviceAssistant } from './onDevice';
import { OpacitySlider } from './OpacitySlider';
import { readyStatusText, voiceHint } from './panelChrome';
import {
  bottomOffset,
  cleanTranscript,
  errorMessage,
  firstReadyText,
  repeatRequest,
  showRetry,
  transcriptionNotice,
  warmingText,
} from './panelText';
import { initialPillState, pillReducer, type PillTool } from './pillState';
import {
  arbitratePillGesture,
  clampBubbleY,
  dispatchMenu,
  pillContentOrder,
  pillTopForDock,
  resolveDock,
  resolveHorizontalSwipe,
  useMenuState,
  type ChromeInfo,
  type DragAxis,
} from './menuState';
import { menuInsets, topSafeInset, useReduceMotion } from './menuHooks';
import { BUBBLE_SIZE } from './MenuBubble';
import { RESIZE_DIRS, resizeFromDrag, resizeHandlePoint, type ResizeDir } from './resizeHandles';
import { childIndexAt, evenChildBands, insertionLineY, reorderTargetIndex } from './reorderDrag';
import {
  currentVersion,
  initialState,
  previewReducer,
  stripLabel,
  versionsShowing,
  type PreviewAction,
  type PreviewState,
} from './previewState';
import {
  fetchPoolStatus,
  fetchSwipeToken,
  keepVersion,
  referencePayload,
  streamRedesign,
  type PoolStatus,
  type VersionPayload,
} from './redesignClient';
import {
  canAddToComponent,
  effectiveImageMode,
  inspirationLabel,
  type ImageMode,
  type ReferenceImage,
} from './referenceImage';
import { getLastProps, resetComponent, swapComponent } from './registry';
import { DEFAULT_SERVER_URL } from './serverUrl';
import type { SwipeImpl, SwipeMeta } from './types';
import { transcribeVoice, type VoiceClip } from './voiceClient';

export type VoiceRecorder = {
  start: () => Promise<boolean>;
  stop: () => Promise<VoiceClip | null>;
};

type RedesignPanelProps = {
  meta: SwipeMeta;
  frame: OverlayFrame;
  serverUrl: string;
  metroOrigin: string | null;
  onServerUrlChange: (url: string) => void;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
  onDismiss: () => void;
  onVersionsShowingChange: (showing: boolean) => void;
  onChromeChange?: (chrome: ChromeInfo) => void;
  onOverlayVisibleChange?: (visible: boolean) => void;
  onVersionShown: () => void;
  onAdjustShown?: () => void;
  onAdjustShowingChange?: (showing: boolean) => void;
  onKeptChange?: (kept: boolean) => void;
  onPillExpandedChange?: (expanded: boolean) => void;
  instanceCount?: number;
  deleteSignal?: number;
  onSwipeOff?: () => void;
  onAppAction?: (kind: AppAction) => void;
  appLoading?: boolean;
  appError?: string | null;
  pickImage?: (source: 'library' | 'camera') => Promise<ReferenceImage | null>;
  voice?: VoiceRecorder;
  onDevice?: OnDeviceAssistant | null;
  chat?: ChatSession;
  onChatChange?: (componentId: string, session: ChatSession) => void;
};

type StatusNotice = {
  kind: 'link' | 'voice' | 'image';
  text: string;
};

const SWIPE_THRESHOLD = 36;
const PANEL = '#111827';
const STRIP_HEIGHT = 110;
const STRIP_ROW_HEIGHT = 44;
const SIZE_HANDLE = 28;
const RESIZE_HIT = 40;
const MIN_ADJUST_WIDTH = 40;
const MIN_ADJUST_HEIGHT = 24;
const PILL_BOTTOM = 92;
const PILL_INSET = 10;

export function RedesignPanel({
  meta,
  frame,
  serverUrl,
  metroOrigin,
  onServerUrlChange,
  prepareVersion,
  onDismiss,
  onVersionsShowingChange,
  onChromeChange,
  onOverlayVisibleChange,
  onVersionShown,
  onAdjustShown,
  onAdjustShowingChange,
  onKeptChange,
  onPillExpandedChange,
  instanceCount = 1,
  deleteSignal = 0,
  onSwipeOff,
  onAppAction,
  appLoading,
  appError,
  pickImage,
  voice,
  onDevice,
  chat = emptyChatSession,
  onChatChange,
}: RedesignPanelProps) {
  const [complaint, setComplaint] = useState('');
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  const [linkInput, setLinkInput] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('Keyboard');
  const [imageMode, setImageMode] = useState<ImageMode>('reference');
  const [diffOpen, setDiffOpen] = useState(false);
  const [imageFocus, setImageFocus] = useState<ImageFocus | null>(null);
  const [pool, setPool] = useState<PoolStatus | null>(null);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  const [firstReadyMs, setFirstReadyMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(chat.messages);
  const [history, setHistory] = useState<string[]>(chat.history);
  const [carriedVersions, setCarriedVersions] = useState<VersionPayload[]>(chat.versions);
  const [attached, setAttached] = useState<ReferenceImage | null>(null);
  const [openUi, dispatchOpenUi] = useReducer(askOpenUiReducer, null);
  const [attaching, setAttaching] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [linking, setLinking] = useState(false);
  const [statusNotice, setStatusNotice] = useState<StatusNotice | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [pillMeasuredHeight, setPillMeasuredHeight] = useState(0);
  const [pill, pillDispatch] = useReducer(pillReducer, initialPillState);
  const menu = useMenuState();
  const reduceMotion = useReduceMotion();
  const [pillX] = useState(() => new Animated.Value(0));
  const [pillY] = useState(() => new Animated.Value(0));
  const [inAdjust, setInAdjust] = useState(true);
  const [adjustModel, setAdjustModel] = useState<AdjustModel | null>(null);
  const [adjustLoading, setAdjustLoading] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustValues, setAdjustValues] = useState<AdjustValues>(initialAdjustValues);
  const [adjustNotice, setAdjustNotice] = useState<string | null>(null);
  const [adjustKeeping, setAdjustKeeping] = useState(false);
  const [scopeWhole, setScopeWhole] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertShowing, setInsertShowing] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [deleteKeeping, setDeleteKeeping] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reorderDrag, setReorderDrag] = useState<{ from: number; pointerY: number } | null>(null);
  const deleteSignalRef = useRef(deleteSignal);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const askOpen = pill.active === 'Ask';
  const expanded = pill.active !== null;

  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const poolRef = useRef<PoolStatus | null>(pool);
  poolRef.current = pool;
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const carriedVersionsRef = useRef<VersionPayload[]>(carriedVersions);
  carriedVersionsRef.current = carriedVersions;
  const attachedRef = useRef<ReferenceImage | null>(attached);
  attachedRef.current = attached;
  const openUiRef = useRef(openUi);
  openUiRef.current = openUi;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const imageFocusRef = useRef<ImageFocus | null>(imageFocus);
  imageFocusRef.current = imageFocus;
  const messageIdRef = useRef(lastMessageId(chat.messages));
  const lastRequestRef = useRef<string | null>(lastRequest(chat.history));
  const chatRef = useRef<ScrollViewInstance>(null);
  const adjustModeRef = useRef(true);
  const adjustLoadingRef = useRef(false);
  const adjustModelRef = useRef<AdjustModel | null>(null);
  adjustModelRef.current = adjustModel;
  const adjustValuesRef = useRef<AdjustValues>(adjustValues);
  adjustValuesRef.current = adjustValues;
  const adjustSourceRef = useRef<string | null>(null);
  const adjustFrameRef = useRef(frame);
  adjustFrameRef.current = frame;
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingChangesRef = useRef<AdjustChange[]>([]);
  const previewSeqRef = useRef(0);
  const widthDragStartRef = useRef(0);
  const heightDragStartRef = useRef(0);
  const onAdjustShownRef = useRef(onAdjustShown);
  onAdjustShownRef.current = onAdjustShown;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const pillHeightRef = useRef(pillMeasuredHeight);
  pillHeightRef.current = pillMeasuredHeight;
  const bottomPillBottomRef = useRef(PILL_BOTTOM);
  const dragRef = useRef<{ axis: DragAxis | null; peakVx: number; peakVy: number }>({
    axis: null,
    peakVx: 0,
    peakVy: 0,
  });

  const addMessage = useCallback((role: ChatMessage['role'], text: string, imageUri?: string) => {
    messageIdRef.current += 1;
    const message: ChatMessage = { id: messageIdRef.current, role, text, imageUri };
    messagesRef.current = [...messagesRef.current, message];
    setMessages(messagesRef.current);
  }, []);

  const chosen = currentVersion(preview);
  const readyCount = preview.versions.length;
  const kept = preview.status === 'kept';
  const versionsActive = readyCount > 0 && chosen !== null && !kept;
  const adjustMode = inAdjust;
  const activeImageMode = effectiveImageMode(imageMode, attached);
  const focusNeeded = attached !== null && activeImageMode === 'reference' && !aspectMatches(frame, attached);
  const overlayEligible = attached !== null && activeImageMode === 'reference' && !focusNeeded;
  const showingOverlay =
    !adjustMode && overlayShowing(overlayEligible, overlayVisible, preview.status);
  const adjustChanges = useMemo(
    () => (adjustModel ? buildAdjustChanges(adjustModel, adjustValues) : []),
    [adjustModel, adjustValues],
  );
  const onOverlayVisibleChangeRef = useRef(onOverlayVisibleChange);
  onOverlayVisibleChangeRef.current = onOverlayVisibleChange;
  useEffect(() => {
    onOverlayVisibleChangeRef.current?.(showingOverlay);
  }, [showingOverlay]);
  useEffect(() => () => onOverlayVisibleChangeRef.current?.(false), []);

  const onDeviceRef = useRef(onDevice);
  onDeviceRef.current = onDevice;
  useEffect(() => {
    if (!onDevice) return;
    let cancelled = false;
    void onDevice
      .suggestRequests({
        name: meta.name,
        file: meta.relativeFile,
        props: getLastProps(meta.id),
      })
      .then((next) => {
        if (!cancelled && next) setSuggestions(next);
      });
    return () => {
      cancelled = true;
    };
  }, [onDevice, meta.id, meta.name, meta.relativeFile]);

  const adjustShowing = adjustMode && !kept;
  const onAdjustShowingChangeRef = useRef(onAdjustShowingChange);
  onAdjustShowingChangeRef.current = onAdjustShowingChange;
  useEffect(() => {
    onAdjustShowingChangeRef.current?.(adjustShowing);
  }, [adjustShowing]);
  useEffect(() => () => onAdjustShowingChangeRef.current?.(false), []);

  const onKeptChangeRef = useRef(onKeptChange);
  onKeptChangeRef.current = onKeptChange;
  useEffect(() => {
    onKeptChangeRef.current?.(kept);
  }, [kept]);
  useEffect(() => () => onKeptChangeRef.current?.(false), []);

  const onChatChangeRef = useRef(onChatChange);
  onChatChangeRef.current = onChatChange;
  useEffect(() => {
    onChatChangeRef.current?.(meta.id, {
      messages,
      versions: sessionVersions(preview.versions, carriedVersions),
      history,
    });
  }, [meta.id, messages, preview.versions, carriedVersions, history]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', (event) =>
      setKeyboardHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const showing = versionsShowing(preview) || insertShowing;
  const onShowingChangeRef = useRef(onVersionsShowingChange);
  onShowingChangeRef.current = onVersionsShowingChange;
  useEffect(() => {
    onShowingChangeRef.current(showing);
  }, [showing]);
  useEffect(() => () => onShowingChangeRef.current(false), []);

  const previousVersionsActiveRef = useRef(versionsActive);
  useEffect(() => {
    if (previousVersionsActiveRef.current === versionsActive) return;
    previousVersionsActiveRef.current = versionsActive;
    if (versionsActive) pillDispatch({ type: 'collapse' });
  }, [versionsActive]);

  const windowHeight = Dimensions.get('window').height;
  const topInset = topSafeInset();
  const bottomPillBottom =
    keyboardHeight > 0
      ? keyboardHeight + 8 + (versionsActive ? STRIP_HEIGHT + 6 : 0)
      : versionsActive
        ? bottomOffset(0) + STRIP_HEIGHT + 6
        : PILL_BOTTOM;
  bottomPillBottomRef.current = bottomPillBottom;
  const chromeVisible = menu.mode === 'pill' && !kept;
  const chromeHeight = chromeVisible
    ? pillMeasuredHeight + (versionsActive ? STRIP_HEIGHT + 6 : 0)
    : 0;
  const chromeKeyboardHeight = menu.dock === 'bottom' ? keyboardHeight : 0;
  const onChromeChangeRef = useRef(onChromeChange);
  onChromeChangeRef.current = onChromeChange;
  useEffect(() => {
    onChromeChangeRef.current?.({
      dock: menu.dock,
      visible: chromeVisible,
      height: chromeHeight,
      keyboardHeight: chromeKeyboardHeight,
    });
  }, [menu.dock, chromeVisible, chromeHeight, chromeKeyboardHeight]);

  const onPillExpandedChangeRef = useRef(onPillExpandedChange);
  onPillExpandedChangeRef.current = onPillExpandedChange;
  useEffect(() => {
    onPillExpandedChangeRef.current?.(expanded);
  }, [expanded]);
  useEffect(() => () => onPillExpandedChangeRef.current?.(false), []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      let token: string | null = null;
      try {
        token = await fetchSwipeToken(metroOrigin);
        const status = await fetchPoolStatus(serverUrl, fetch, token ?? undefined);
        if (cancelled) return;
        setPool(status);
        setUnreachable(null);
        timer = setTimeout(check, status.ready ? 2000 : 800);
      } catch (error) {
        if (cancelled) return;
        if (serverUrl !== DEFAULT_SERVER_URL) {
          try {
            const localStatus = await fetchPoolStatus(DEFAULT_SERVER_URL, fetch, token ?? undefined);
            if (cancelled) return;
            onServerUrlChange(DEFAULT_SERVER_URL);
            setPool(localStatus);
            setUnreachable(null);
            return;
          } catch {
            // fall through to the unreachable message
          }
        }
        setPool(null);
        setUnreachable(errorMessage(error, serverUrl));
        timer = setTimeout(check, 1500);
      }
    };
    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [serverUrl, metroOrigin, onServerUrlChange]);
  const implsRef = useRef<Map<number, SwipeImpl>>(new Map());
  const runIdRef = useRef(0);

  const commit = useCallback((action: PreviewAction): PreviewState => {
    const next = previewReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch(action);
    return next;
  }, []);

  const onVersionShownRef = useRef(onVersionShown);
  onVersionShownRef.current = onVersionShown;

  useEffect(() => {
    if (!adjustMode) return;
    const timer = setTimeout(() => onVersionShownRef.current(), 120);
    return () => clearTimeout(timer);
  }, [adjustMode, adjustModel]);

  const runJob = useCallback(async (
    text: string,
    image: ReferenceImage | null,
    fresh: boolean,
    clearComplaint: boolean,
    addImage = false,
  ) => {
    const history = fresh
      ? []
      : messagesRef.current.map((message) => ({ role: message.role, text: message.text }));
    const versions = fresh
      ? []
      : sessionVersions(stateRef.current.versions, carriedVersionsRef.current).map((version) => ({
          direction: version.direction,
          source: version.source,
        }));
    const baseSource = fresh ? undefined : currentVersion(stateRef.current)?.source;
    const imageUri = image ? `data:${image.mimeType};base64,${image.base64}` : undefined;
    const requestText =
      image && !aspectMatches(frameRef.current, image)
        ? withImageFocus(text, imageFocusRef.current)
        : text.trim();

    lastRequestRef.current = text;
    setHistory((previous) => recordRequest(previous, text));
    carriedVersionsRef.current = [];
    setCarriedVersions([]);
    addMessage('user', requestText, imageUri);
    if (clearComplaint) setComplaint('');

    const runId = ++runIdRef.current;
    implsRef.current = new Map();
    setFirstReadyMs(null);
    setNotice(null);
    commit({ type: 'start' });
    const startedAt = Date.now();
    try {
      const token = await fetchSwipeToken(metroOrigin);
      for await (const event of streamRedesign({
        serverUrl,
        ...(token ? { token } : {}),
        componentId: meta.id,
        relativeFile: meta.relativeFile,
        name: meta.name,
        signature: meta.signature,
        allowedImports: meta.imports.map((entry) => entry.source),
        complaint: requestText,
        ...(baseSource !== undefined ? { baseSource } : {}),
        ...(history.length > 0 ? { history } : {}),
        ...(versions.length > 0 ? { versions } : {}),
        ...referencePayload(image),
        ...(addImage ? { addImage: true } : {}),
        ...askOpenUiPayload(openUiRef.current),
      })) {
        if (runIdRef.current !== runId) return;
        if (event.type === 'plan') {
          commit({ type: 'plan', plan: event.plan });
          addMessage('assistant', event.plan);
          continue;
        }
        if (event.type === 'question') {
          commit({ type: 'question', question: event.question });
          addMessage('assistant', event.question);
          continue;
        }
        if (event.type === 'version') {
          const versionWithAsset =
            event.version.assetRequire && image
              ? {
                  ...event.version,
                  assetUri: `data:${image.mimeType};base64,${image.base64}`,
                }
              : event.version;
          const impl = await prepareVersion(meta, versionWithAsset);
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
          const nextChosen = currentVersion(next);
          const chosenImpl = nextChosen ? implsRef.current.get(nextChosen.index) : undefined;
          if (nextChosen && chosenImpl) {
            swapComponent(meta.id, chosenImpl, nextChosen.signature);
            onVersionShownRef.current();
          }
          setFirstReadyMs((previous) => {
            if (previous !== null) return previous;
            const elapsed = Date.now() - startedAt;
            console.log(`[swipe] first version ready in ${elapsed}ms`);
            return elapsed;
          });
        } else {
          commit({ type: 'done', jobId: event.jobId, dropped: event.dropped });
          console.log(`[swipe] all versions ready in ${Date.now() - startedAt}ms`);
        }
      }
    } catch (error) {
      if (runIdRef.current !== runId) return;
      commit({ type: 'streamError', error: errorMessage(error, serverUrl) });
    }
  }, [addMessage, commit, meta, metroOrigin, prepareVersion, serverUrl]);

  const send = useCallback(async (
    textOverride?: string,
    imageOverride?: ReferenceImage | null,
    fresh = false,
  ): Promise<boolean> => {
    const imageForSend = imageOverride !== undefined ? imageOverride : attachedRef.current;
    const addImage = effectiveImageMode(imageMode, imageForSend) === 'add';
    const rawText = (textOverride ?? complaint).trim();
    const text = rawText || (addImage ? 'Add this photo to the component' : '');
    if (
      !text ||
      linking ||
      (poolRef.current !== null && !poolRef.current.ready) ||
      stateRef.current.status === 'streaming' ||
      stateRef.current.status === 'keeping' ||
      stateRef.current.status === 'kept'
    ) {
      return false;
    }
    const link = imageOverride === undefined ? parseLinkMessage(text) : null;
    if (!link) {
      const image = imageForSend;
      if (
        image &&
        !addImage &&
        !aspectMatches(frameRef.current, image) &&
        !imageFocusRef.current
      ) {
        return false;
      }
      await runJob(text, image, fresh, textOverride === undefined, addImage);
      return true;
    }
    setStatusNotice(null);
    setLinking(true);
    setStatusNotice({ kind: 'link', text: 'Screenshotting link…' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const image = await fetchLinkScreenshot(serverUrl, link.url, token ?? undefined);
      setAttached(image);
      setImageFocus(null);
      setOverlayVisible(true);
      setOverlayOpacity(0.5);
      onVersionShownRef.current();
      const host = linkHost(link.url);
      console.log(`[swipe] link screenshot ready for ${host}`);
      if (!link.rest) {
        addMessage('user', link.url);
        addMessage('assistant', `Screenshot of ${host} attached as the reference image.`);
        if (textOverride === undefined) setComplaint('');
        setStatusNotice({
          kind: 'link',
          text: 'Screenshot attached — add a message or tap Match this',
        });
        return true;
      }
      setStatusNotice({ kind: 'link', text: `Screenshot of ${host} attached` });
      await runJob(link.rest, image, fresh, textOverride === undefined);
      return true;
    } catch (error) {
      setStatusNotice({ kind: 'link', text: errorMessage(error, serverUrl) });
      return false;
    } finally {
      setLinking(false);
    }
  }, [addMessage, complaint, imageMode, linking, metroOrigin, runJob, serverUrl]);

  const attach = useCallback(
    async (source: 'library' | 'camera') => {
      if (!pickImage || attaching) return;
      setAttaching(true);
      setStatusNotice(null);
      try {
        const image = await pickImage(source);
        if (image) {
          setAttached(image);
          setImageFocus(null);
          setOverlayVisible(true);
          setOverlayOpacity(0.5);
          onVersionShownRef.current();
        }
      } catch (error) {
        setStatusNotice({ kind: 'image', text: errorMessage(error, serverUrl) });
      } finally {
        setAttaching(false);
      }
    },
    [attaching, pickImage, serverUrl],
  );

  const removeImage = useCallback(() => {
    setAttached(null);
    setImageFocus(null);
    setImageMode('reference');
  }, []);

  const searchInspiration = useCallback(
    async (query: string, platform: MobbinPlatform): Promise<MobbinSearchScreen[]> => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        return await searchMobbin(serverUrl, { query, platform }, token ?? undefined);
      } catch (error) {
        throw new Error(errorMessage(error, serverUrl));
      }
    },
    [metroOrigin, serverUrl],
  );

  const chooseInspiration = useCallback(
    async (screen: MobbinSearchScreen) => {
      let image: ReferenceImage;
      try {
        const token = await fetchSwipeToken(metroOrigin);
        image = await fetchMobbinImage(serverUrl, screen.id, token ?? undefined);
      } catch (error) {
        throw new Error(errorMessage(error, serverUrl));
      }
      setAttached(image);
      setImageMode('reference');
      setImageFocus(null);
      setOverlayVisible(true);
      setOverlayOpacity(0.5);
      onVersionShownRef.current();
      setInputMode('Keyboard');
      setStatusNotice(null);
      addMessage('assistant', `Attached ${screen.appName} from Mobbin as the reference image.`);
    },
    [addMessage, metroOrigin, serverUrl],
  );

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
    dispatchOpenUi({ type: 'choose', entry });
    setInputMode('Keyboard');
    setStatusNotice(null);
  }, []);

  const matchThis = useCallback(() => {
    const image = attachedRef.current;
    if (!image) return;
    if (!aspectMatches(frameRef.current, image) && !imageFocusRef.current) return;
    void send('Match this reference image', image, true);
  }, [send]);

  const submitLink = useCallback(async () => {
    const text = linkInput.trim();
    if (!text) return;
    const ok = await send(text);
    if (ok) setLinkInput('');
  }, [linkInput, send]);

  const toggleVoice = useCallback(async () => {
    if (!voice || transcribing) return;
    if (!recording) {
      setStatusNotice(null);
      try {
        const started = await voice.start();
        if (started) {
          setRecording(true);
        } else {
          setStatusNotice({ kind: 'voice', text: 'Microphone access is needed to record voice.' });
        }
      } catch (error) {
        setStatusNotice({ kind: 'voice', text: errorMessage(error, serverUrl) });
      }
      return;
    }
    setRecording(false);
    let clip: VoiceClip | null = null;
    try {
      clip = await voice.stop();
    } catch (error) {
      setStatusNotice({ kind: 'voice', text: errorMessage(error, serverUrl) });
      return;
    }
    if (!clip) {
      setStatusNotice({ kind: 'voice', text: 'Nothing was recorded — try again.' });
      return;
    }
    setTranscribing(true);
    setStatusNotice({ kind: 'voice', text: 'Transcribing…' });
    let transcript: string | null = null;
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await transcribeVoice(serverUrl, clip, token ?? undefined);
      transcript = cleanTranscript(result.text);
      if (transcript) setComplaint(transcript);
      setInputMode(modeAfterTranscription(transcript));
      setStatusNotice({ kind: 'voice', text: transcriptionNotice(result) });
      console.log(
        `[swipe] transcribed in ${result.durationMs}ms model=${result.model} bytes=${clip.bytes.length}`,
      );
    } catch (error) {
      setStatusNotice({ kind: 'voice', text: errorMessage(error, serverUrl) });
    } finally {
      setTranscribing(false);
    }
    if (!transcript || !onDeviceRef.current) return;
    const cleaned = await onDeviceRef.current.cleanupTranscript(transcript);
    if (cleaned) setComplaint((current) => (current === transcript ? cleaned : current));
  }, [voice, transcribing, recording, serverUrl, metroOrigin]);

  const moreLikeThis = useCallback(() => {
    const version = currentVersion(stateRef.current);
    const last = repeatRequest(lastRequestRef.current);
    if (version && last) void send(last);
  }, [send]);

  const move = useCallback(
    (delta: number) => {
      const next = commit({ type: 'move', delta });
      const version = currentVersion(next);
      const impl = version ? implsRef.current.get(version.index) : undefined;
      if (version && impl) {
        swapComponent(meta.id, impl, version.signature);
        onVersionShownRef.current();
      }
    },
    [commit, meta.id],
  );

  const keep = useCallback(async () => {
    const state = stateRef.current;
    const version = currentVersion(state);
    if (!state.jobId || !version) return;
    setDiffOpen(false);
    commit({ type: 'keepStart' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await keepVersion(serverUrl, state.jobId, version.index, fetch, token ?? undefined);
      commit({
        type: 'keepDone',
        file: result.file,
        diff: result.diff,
        ...(result.tokenUsage ? { tokenUsage: result.tokenUsage } : {}),
        ...(result.pullRequest ? { pullRequest: result.pullRequest } : {}),
      });
    } catch (error) {
      commit({ type: 'keepError', error: errorMessage(error, serverUrl) });
    }
  }, [commit, metroOrigin, serverUrl]);

  const discard = useCallback(() => {
    runIdRef.current += 1;
    implsRef.current = new Map();
    resetComponent(meta.id);
    commit({ type: 'discard' });
    setFirstReadyMs(null);
    setNotice('Discarded · file unchanged');
  }, [commit, meta.id]);

  const refreshAdjustFrame = useCallback(() => {
    onAdjustShownRef.current?.();
    setTimeout(() => onAdjustShownRef.current?.(), 250);
    setTimeout(() => onAdjustShownRef.current?.(), 600);
  }, []);

  const runAdjustPreview = useCallback(
    async (changes: AdjustChange[]) => {
      const seq = ++previewSeqRef.current;
      if (changes.length === 0) {
        resetComponent(meta.id);
        adjustSourceRef.current = null;
        setAdjustNotice(null);
        refreshAdjustFrame();
        return;
      }
      try {
        const token = await fetchSwipeToken(metroOrigin);
        const result = await previewAdjust({
          serverUrl,
          relativeFile: meta.relativeFile,
          name: meta.name,
          signature: meta.signature,
          allowedImports: meta.imports.map((entry) => entry.source),
          changes,
          ...(token ? { token } : {}),
        });
        if (seq !== previewSeqRef.current || !adjustModeRef.current) return;
        adjustSourceRef.current = result.baseSource;
        if (result.ok && result.code) {
          const impl = await prepareVersion(meta, {
            index: -1,
            code: result.code,
            source: result.source,
            signature: meta.signature,
            name: meta.name,
            direction: 'adjust',
            ...(result.tokenModule ? { tokenModule: result.tokenModule } : {}),
          });
          if (seq !== previewSeqRef.current || !adjustModeRef.current) return;
          if (impl) {
            swapComponent(meta.id, impl, meta.signature);
            refreshAdjustFrame();
          }
          setAdjustNotice(
            result.unsupported.length > 0
              ? 'Previewed the literal values. Keep will ask the model for the rest.'
              : null,
          );
        } else {
          const reason = result.unsupported[0]?.reason ?? 'the change cannot be previewed';
          setAdjustNotice(
            `Live preview isn't available: ${reason} Keep will ask the model for the exact values.`,
          );
        }
      } catch (error) {
        if (seq !== previewSeqRef.current || !adjustModeRef.current) return;
        setAdjustNotice(errorMessage(error, serverUrl));
      }
    },
    [meta, metroOrigin, prepareVersion, refreshAdjustFrame, serverUrl],
  );

  const schedulePreviewRef = useRef<(changes: AdjustChange[]) => void>(() => {});
  const schedulePreview = useCallback(
    (changes: AdjustChange[]) => {
      pendingChangesRef.current = changes;
      if (previewTimerRef.current) return;
      previewTimerRef.current = setTimeout(() => {
        previewTimerRef.current = null;
        const next = pendingChangesRef.current;
        void runAdjustPreview(next).finally(() => {
          if (JSON.stringify(pendingChangesRef.current) !== JSON.stringify(next)) {
            schedulePreviewRef.current(pendingChangesRef.current);
          }
        });
      }, 70);
    },
    [runAdjustPreview],
  );
  schedulePreviewRef.current = schedulePreview;

  useEffect(
    () => () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      previewSeqRef.current += 1;
    },
    [],
  );

  const applyAdjustValues = useCallback((next: AdjustValues) => {
    adjustValuesRef.current = next;
    setAdjustValues(next);
    const model = adjustModelRef.current;
    if (model) schedulePreviewRef.current(buildAdjustChanges(model, next));
  }, []);

  const clearAdjustPreview = useCallback(() => {
    previewSeqRef.current += 1;
    pendingChangesRef.current = [];
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    resetComponent(meta.id);
    refreshAdjustFrame();
  }, [meta.id, refreshAdjustFrame]);

  const resetAdjust = useCallback(() => {
    clearAdjustPreview();
    adjustValuesRef.current = initialAdjustValues();
    setAdjustValues(initialAdjustValues());
    setAdjustNotice(null);
    setAdjustError(null);
    adjustSourceRef.current = null;
  }, [clearAdjustPreview]);

  const loadAdjustModel = useCallback(() => {
    if (adjustModelRef.current || adjustLoadingRef.current) return;
    adjustLoadingRef.current = true;
    setAdjustLoading(true);
    void (async () => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        const model = await fetchAdjustModel(
          serverUrl,
          { relativeFile: meta.relativeFile, name: meta.name },
          fetch,
          token ?? undefined,
        );
        setAdjustModel(model);
      } catch (error) {
        if (adjustModeRef.current) setAdjustError(errorMessage(error, serverUrl));
      } finally {
        adjustLoadingRef.current = false;
        setAdjustLoading(false);
      }
    })();
  }, [meta.name, meta.relativeFile, metroOrigin, serverUrl]);

  useEffect(() => {
    loadAdjustModel();
  }, [loadAdjustModel]);

  useEffect(() => {
    if (deleteSignal === deleteSignalRef.current) return;
    deleteSignalRef.current = deleteSignal;
    if (deleteSignal > 0) {
      Keyboard.dismiss();
      setDeleteError(null);
      setDeleteMode(true);
    }
  }, [deleteSignal]);

  const enterAdjustMode = useCallback(() => {
    setInAdjust(true);
    adjustModeRef.current = true;
    if (inAdjust) {
      loadAdjustModel();
      return;
    }
    runIdRef.current += 1;
    implsRef.current = new Map();
    resetComponent(meta.id);
    commit({ type: 'discard' });
    setFirstReadyMs(null);
    setNotice(null);
    setDiffOpen(false);
    setAdjustNotice(null);
    setAdjustError(null);
    adjustSourceRef.current = null;
    adjustValuesRef.current = initialAdjustValues();
    setAdjustValues(initialAdjustValues());
    loadAdjustModel();
  }, [commit, inAdjust, loadAdjustModel, meta.id]);

  const enterAskMode = useCallback(() => {
    if (!inAdjust) return;
    adjustModeRef.current = false;
    clearAdjustPreview();
    adjustValuesRef.current = initialAdjustValues();
    setAdjustValues(initialAdjustValues());
    setAdjustNotice(null);
    setAdjustError(null);
    adjustSourceRef.current = null;
    setInAdjust(false);
  }, [clearAdjustPreview, inAdjust]);

  const keepAdjustChanges = useCallback(async () => {
    const model = adjustModelRef.current;
    if (!model || adjustKeeping) return;
    const changes = buildAdjustChanges(model, adjustValuesRef.current);
    if (changes.length === 0) return;
    previewSeqRef.current += 1;
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    setAdjustKeeping(true);
    setAdjustError(null);
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const baseSource = adjustSourceRef.current;
      const result = await keepAdjust({
        serverUrl,
        relativeFile: meta.relativeFile,
        name: meta.name,
        signature: meta.signature,
        allowedImports: meta.imports.map((entry) => entry.source),
        changes,
        ...(baseSource ? { baseSource } : {}),
        ...(token ? { token } : {}),
      });
      commit({
        type: 'keepDone',
        file: result.file,
        diff: result.diff,
        ...(result.tokenUsage ? { tokenUsage: result.tokenUsage } : {}),
        ...(result.pullRequest ? { pullRequest: result.pullRequest } : {}),
      });
    } catch (error) {
      setAdjustError(errorMessage(error, serverUrl));
    } finally {
      setAdjustKeeping(false);
    }
  }, [adjustKeeping, commit, meta, metroOrigin, serverUrl]);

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

  const pillHeightAt = useCallback(
    (dock: 'top' | 'bottom') =>
      pillTopForDock({
        dock,
        windowHeight: Dimensions.get('window').height,
        pillHeight: pillHeightRef.current || 64,
        bottomPillBottom: bottomPillBottomRef.current,
        topInset: topSafeInset(),
      }),
    [],
  );
  const springPill = useCallback(
    (value: Animated.Value, to: number) => {
      if (reduceMotionRef.current) {
        value.setValue(to);
        return;
      }
      Animated.spring(value, {
        toValue: to,
        stiffness: 320,
        damping: 30,
        mass: 1,
        useNativeDriver: false,
      }).start();
    },
    [],
  );
  const finishPillDrag = useCallback(
    (dx: number, dy: number, vx: number, vy: number) => {
      const axis = dragRef.current.axis;
      const releaseVx = Math.abs(vx) > Math.abs(dragRef.current.peakVx) ? vx : dragRef.current.peakVx;
      const releaseVy = Math.abs(vy) > Math.abs(dragRef.current.peakVy) ? vy : dragRef.current.peakVy;
      dragRef.current.axis = null;
      dragRef.current.peakVx = 0;
      dragRef.current.peakVy = 0;
      if (!axis) return;
      if (axis === 'vertical') {
        const current = menuRef.current;
        const currentTop = pillHeightAt(current.dock) + dy;
        const nextDock = resolveDock({
          releaseTop: currentTop,
          velocityY: releaseVy,
          topDockTop: pillHeightAt('top'),
          bottomDockTop: pillHeightAt('bottom'),
        });
        if (nextDock !== current.dock) {
          const nextTop = pillHeightAt(nextDock);
          if (reduceMotionRef.current) {
            pillY.setValue(0);
          } else {
            pillY.setValue(currentTop - nextTop);
          }
          dispatchMenu({ type: 'setDock', dock: nextDock });
          springPill(pillY, 0);
        } else {
          springPill(pillY, 0);
        }
        return;
      }
      const current = menuRef.current;
      const height = pillHeightRef.current || 64;
      const intent = resolveHorizontalSwipe({ dx, vx: releaseVx, width: Dimensions.get('window').width });
      if (intent.kind === 'none') {
        springPill(pillX, 0);
        return;
      }
      const centerY = clampBubbleY(
        pillHeightAt(current.dock) + height / 2,
        Dimensions.get('window').height,
        menuInsets(),
        BUBBLE_SIZE,
      );
      pillX.setValue(0);
      if (intent.kind === 'hide') {
        dispatchMenu({ type: 'hide', side: intent.side, bubbleY: centerY, from: 'pill' });
      } else {
        dispatchMenu({ type: 'collapse', side: intent.side, bubbleY: centerY });
      }
    },
    [pillHeightAt, springPill, pillX, pillY],
  );
  const collapseMenu = useCallback(() => {
    const current = menuRef.current;
    const height = pillHeightRef.current || 64;
    const centerY = clampBubbleY(
      pillHeightAt(current.dock) + height / 2,
      Dimensions.get('window').height,
      menuInsets(),
      BUBBLE_SIZE,
    );
    dispatchMenu({ type: 'collapse', side: current.side, bubbleY: centerY });
  }, [pillHeightAt]);
  const hideMenu = useCallback(() => {
    const current = menuRef.current;
    const height = pillHeightRef.current || 64;
    const centerY = clampBubbleY(
      pillHeightAt(current.dock) + height / 2,
      Dimensions.get('window').height,
      menuInsets(),
      BUBBLE_SIZE,
    );
    dispatchMenu({ type: 'hide', side: current.side, bubbleY: centerY, from: 'pill' });
  }, [pillHeightAt]);
  const pillPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          arbitratePillGesture({ start: 'background', dx: gesture.dx, dy: gesture.dy, locked: dragRef.current.axis })
            .owner === 'pill',
        onPanResponderGrant: () => {
          dragRef.current.axis = null;
          dragRef.current.peakVx = 0;
          dragRef.current.peakVy = 0;
        },
        onPanResponderMove: (_, gesture) => {
          if (!dragRef.current.axis) {
            const result = arbitratePillGesture({
              start: 'background',
              dx: gesture.dx,
              dy: gesture.dy,
              locked: null,
            });
            if (!result.axis) return;
            dragRef.current.axis = result.axis;
          }
          if (Math.abs(gesture.vx) > Math.abs(dragRef.current.peakVx)) {
            dragRef.current.peakVx = gesture.vx;
          }
          if (Math.abs(gesture.vy) > Math.abs(dragRef.current.peakVy)) {
            dragRef.current.peakVy = gesture.vy;
          }
          if (dragRef.current.axis === 'horizontal') pillX.setValue(gesture.dx);
          else pillY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_, gesture) => {
          finishPillDrag(gesture.dx, gesture.dy, gesture.vx, gesture.vy);
        },
        onPanResponderTerminate: () => {
          dragRef.current.axis = null;
          springPill(pillX, 0);
          springPill(pillY, 0);
        },
      }),
    [finishPillDrag, pillX, pillY, springPill],
  );
  const handlePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragRef.current.axis = null;
          dragRef.current.peakVx = 0;
          dragRef.current.peakVy = 0;
        },
        onPanResponderMove: (_, gesture) => {
          if (!dragRef.current.axis) {
            const result = arbitratePillGesture({
              start: 'handle',
              dx: gesture.dx,
              dy: gesture.dy,
              locked: null,
            });
            if (!result.axis) return;
            dragRef.current.axis = result.axis;
          }
          if (Math.abs(gesture.vx) > Math.abs(dragRef.current.peakVx)) {
            dragRef.current.peakVx = gesture.vx;
          }
          if (Math.abs(gesture.vy) > Math.abs(dragRef.current.peakVy)) {
            dragRef.current.peakVy = gesture.vy;
          }
          if (dragRef.current.axis === 'horizontal') pillX.setValue(gesture.dx);
          else pillY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_, gesture) => {
          finishPillDrag(gesture.dx, gesture.dy, gesture.vx, gesture.vy);
        },
        onPanResponderTerminate: () => {
          dragRef.current.axis = null;
          springPill(pillX, 0);
          springPill(pillY, 0);
        },
      }),
    [finishPillDrag, pillX, pillY, springPill],
  );
  const moveDock = useCallback(
    (dock: 'top' | 'bottom') => {
      const current = menuRef.current;
      if (current.dock === dock) return;
      const fromTop = pillHeightAt(current.dock);
      const toTop = pillHeightAt(dock);
      if (reduceMotionRef.current) {
        pillY.setValue(0);
      } else {
        pillY.setValue(fromTop - toTop);
      }
      dispatchMenu({ type: 'setDock', dock });
      springPill(pillY, 0);
    },
    [pillHeightAt, springPill, pillY],
  );

  const resizeHandle = useCallback(
    (dir: ResizeDir) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const model = adjustModelRef.current;
          const values = adjustValuesRef.current;
          widthDragStartRef.current =
            values.width ?? model?.width?.value ?? Math.round(adjustFrameRef.current.width);
          heightDragStartRef.current =
            values.height ?? model?.height?.value ?? Math.round(adjustFrameRef.current.height);
        },
        onPanResponderMove: (_, gesture) => {
          const next = resizeFromDrag({
            startWidth: widthDragStartRef.current,
            startHeight: heightDragStartRef.current,
            minWidth: MIN_ADJUST_WIDTH,
            minHeight: MIN_ADJUST_HEIGHT,
            dir,
            dx: gesture.dx,
            dy: gesture.dy,
          });
          applyAdjustValues({ ...adjustValuesRef.current, width: next.width, height: next.height });
        },
      }),
    [applyAdjustValues],
  );
  const resizePans = useMemo(
    () => RESIZE_DIRS.map((dir) => ({ dir, pan: resizeHandle(dir) })),
    [resizeHandle],
  );

  const reorderChildren = adjustModel?.reorder.reorderable ? adjustModel.reorder.children : [];
  const reorderBands = evenChildBands(frame.top, frame.height, reorderChildren.length);
  const reorderOrder = adjustValues.order ?? reorderChildren.map((child) => child.index);
  const reorderStateRef = useRef({ bands: reorderBands, order: reorderOrder });
  reorderStateRef.current = { bands: reorderBands, order: reorderOrder };
  const applyAdjustRef = useRef(applyAdjustValues);
  applyAdjustRef.current = applyAdjustValues;
  const reorderPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          const pointerY = event.nativeEvent.pageY;
          setReorderDrag({ from: childIndexAt(pointerY, reorderStateRef.current.bands), pointerY });
        },
        onPanResponderMove: (event) => {
          const pointerY = event.nativeEvent.pageY;
          setReorderDrag((current) => (current ? { ...current, pointerY } : current));
        },
        onPanResponderRelease: (event) => {
          const pointerY = event.nativeEvent.pageY;
          setReorderDrag((current) => {
            if (current) {
              const state = reorderStateRef.current;
              const target = reorderTargetIndex(current.from, pointerY, state.bands);
              if (target !== current.from) {
                applyAdjustRef.current({
                  ...adjustValuesRef.current,
                  order: reorderList(state.order, current.from, target),
                });
              }
            }
            return null;
          });
        },
        onPanResponderTerminate: () => setReorderDrag(null),
      }),
    [],
  );

  const warming = pool !== null && !pool.ready;
  const mobbinEnabled = pool?.mobbin === true;
  useEffect(() => {
    if (!mobbinEnabled && inputMode === 'Inspiration') setInputMode('Keyboard');
  }, [inputMode, mobbinEnabled]);
  const busy = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const inputLocked = busy || keeping || kept || warming || linking || recording || transcribing;
  const focusChosen = !focusNeeded || imageFocus !== null;
  const addImageReady = activeImageMode === 'add';
  const sendDisabled = inputLocked || (!complaint.trim() && !addImageReady) || (!addImageReady && !focusChosen);
  const showSuggestions =
    suggestions !== null &&
    suggestions.length > 0 &&
    askOpen &&
    inputMode === 'Keyboard' &&
    complaint === '' &&
    messages.length === 0 &&
    readyCount === 0 &&
    !kept;
  const linkSendDisabled = busy || keeping || kept || warming || linking || !linkInput.trim();
  const matchDisabled = !focusChosen;

  const keepDeleteChanges = async () => {
    if (deleteKeeping) return;
    setDeleteKeeping(true);
    setDeleteError(null);
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await keepDelete(
        { serverUrl, relativeFile: meta.relativeFile, name: meta.name, ...(token ? { token } : {}) },
        fetch,
      );
      setDeleteMode(false);
      commit({
        type: 'keepDone',
        file: result.file,
        diff: result.diff,
        ...(result.pullRequest ? { pullRequest: result.pullRequest } : {}),
      });
    } catch (error) {
      setDeleteError(errorMessage(error, serverUrl));
    } finally {
      setDeleteKeeping(false);
    }
  };

  const handleToolPress = (tool: PillTool) => {
    if (deleteMode) {
      setDeleteMode(false);
      setDeleteError(null);
    }
    if (pill.active === tool) {
      Keyboard.dismiss();
      pillDispatch({ type: 'pressTool', tool });
      return;
    }
    if (tool === 'Ask' && inAdjust) enterAskMode();
    if (tool === 'Style' && !inAdjust) enterAdjustMode();
    pillDispatch({ type: 'pressTool', tool });
    if (tool === 'Ask' && inputMode === 'Keyboard') {
      setTimeout(() => inputRef.current?.focus(), 120);
    } else {
      Keyboard.dismiss();
    }
  };

  const overlayLayout = overlayEligible && attached ? overlayBox(frame, attached) : null;
  const overlayClipBox = overlayEligible && attached && overlayLayout ? overlayClip(frame, overlayLayout) : null;
  const activeTool = pill.active;
  const pillBottom = bottomPillBottom;
  const pillAnchorStyle = menu.dock === 'top' ? { top: topInset } : { bottom: pillBottom };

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
            {preview.plan ? 'Planning and drawing four versions…' : 'Thinking…'}
          </Text>
        </View>
      ) : null}
      {preview.status === 'ready' ? (
        <Text testID="redesign-status" style={styles.status} numberOfLines={1}>
          {readyStatusText(readyCount, Boolean(preview.question))}
        </Text>
      ) : null}
      {keeping ? (
        <Text testID="redesign-status" style={styles.status}>
          Writing {meta.relativeFile}…
        </Text>
      ) : null}
      {preview.error ? (
        <Text testID="redesign-status" style={styles.error}>
          {preview.error}
        </Text>
      ) : null}
      {unreachable && !preview.error ? (
        <Text testID="redesign-unreachable" style={styles.error}>
          {unreachable}
        </Text>
      ) : null}
      {showRetry(preview) ? (
        <Pressable
          testID="redesign-retry"
          accessibilityRole="button"
          accessibilityLabel="Try again"
          style={styles.retry}
          onPress={() => void send()}
        >
          <Icon name="undo" size={16} color="#FFFFFF" />
        </Pressable>
      ) : null}
      {notice && preview.status === 'idle' ? (
        <Text testID="redesign-status" style={styles.status}>
          {notice}
        </Text>
      ) : null}
    </>
  );

  const attribution = attached ? inspirationLabel(attached) : null;

  const attachedPreview = attached && activeImageMode === 'reference' ? (
    <View style={styles.attachedBlock} testID="attached-preview">
      {attribution ? (
        <Text testID="inspiration-attribution" style={styles.modeHint}>
          {attribution}
        </Text>
      ) : null}
      {focusNeeded ? (
        <View style={styles.focusBlock} testID="image-focus">
          <View style={styles.row}>
            <Text style={styles.focusQuestion} numberOfLines={1}>
              Take what from this image?
            </Text>
            <Pressable
              testID="remove-image"
              accessibilityRole="button"
              accessibilityLabel="Remove image"
              style={styles.iconButton}
              onPress={removeImage}
            >
              <Icon name="close" size={16} color="#FFFFFF" />
            </Pressable>
          </View>
          <View style={styles.focusRow}>
            {IMAGE_FOCUS_OPTIONS.map((option) => {
              const selected = imageFocus === option;
              return (
                <Pressable
                  key={option}
                  testID={`focus-${option.toLowerCase()}`}
                  accessibilityRole="button"
                  accessibilityLabel={option}
                  accessibilityState={{ selected }}
                  style={[styles.focusChip, selected && styles.focusChipActive]}
                  onPress={() => setImageFocus(option)}
                >
                  <Text style={[styles.focusChipText, selected && styles.focusChipTextActive]}>
                    {option}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              testID="match-this"
              accessibilityRole="button"
              accessibilityLabel="Match this"
              style={[styles.matchButton, matchDisabled && styles.sendDisabled]}
              disabled={matchDisabled}
              onPress={matchThis}
            >
              <Text style={styles.matchText}>Match this</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.overlayControls}>
          <Pressable
            testID="overlay-toggle"
            accessibilityRole="button"
            accessibilityLabel={overlayVisible ? 'Hide overlay' : 'Show overlay'}
            style={styles.overlayToggle}
            onPress={() => setOverlayVisible((visible) => !visible)}
          >
            <Icon name={overlayVisible ? 'close' : 'photo'} size={16} color="#FDE68A" />
          </Pressable>
          <OpacitySlider value={overlayOpacity} onChange={setOverlayOpacity} />
          <Text testID="overlay-opacity" style={styles.overlayPercent}>
            {Math.round(overlayOpacity * 100)}%
          </Text>
          <Pressable
            testID="match-this"
            accessibilityRole="button"
            accessibilityLabel="Match this"
            style={styles.matchButton}
            onPress={matchThis}
          >
            <Text style={styles.matchText}>Match this</Text>
          </Pressable>
          <Pressable
            testID="remove-image"
            accessibilityRole="button"
            accessibilityLabel="Remove image"
            style={styles.iconButton}
            onPress={removeImage}
          >
            <Icon name="close" size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      )}
    </View>
  ) : null;

  const openUiLabel = askOpenUiChip(openUi);
  const openUiChip = openUiLabel ? (
    <View style={styles.attachedRow} testID="openui-chip">
      <Icon name="openui" size={16} color="#D1D5DB" />
      <Text style={styles.attachedText} numberOfLines={1}>
        {openUiLabel}
      </Text>
      <Pressable
        testID="openui-remove"
        accessibilityRole="button"
        accessibilityLabel="Remove Open UI reference"
        style={styles.attachedRemove}
        onPress={() => dispatchOpenUi({ type: 'remove' })}
      >
        <Icon name="close" size={16} color="#FFFFFF" />
      </Pressable>
    </View>
  ) : null;

  const chatLog =
    messages.length > 0 ? (
      <ScrollView
        ref={chatRef}
        style={styles.chat}
        contentContainerStyle={styles.chatContent}
        testID="chat-log"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => chatRef.current?.scrollToEnd({ animated: false })}
      >
        {messages.map((message) => (
          <View
            key={message.id}
            style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}
          >
            {message.imageUri ? (
              <Image source={{ uri: message.imageUri }} style={styles.bubbleImage} />
            ) : null}
            <Text style={message.role === 'user' ? styles.userText : styles.assistantText}>
              {message.text}
            </Text>
          </View>
        ))}
      </ScrollView>
    ) : null;

  const inputBox = (
    <View style={styles.inputBox}>
      {attached && (inputMode === 'Photo' || inputMode === 'Camera') ? (
        <Image
          source={{ uri: `data:${attached.mimeType};base64,${attached.base64}` }}
          style={styles.inputThumb}
        />
      ) : null}
      {inputMode === 'Link' && linkInput.trim() ? (
        <View style={styles.inputChip}>
          <Icon name="link" size={16} color="#111827" />
        </View>
      ) : null}
      <TextInput
        ref={inputRef}
        testID="redesign-input"
        style={styles.input}
        value={inputMode === 'Link' ? linkInput : complaint}
        onChangeText={inputMode === 'Link' ? setLinkInput : setComplaint}
        placeholder={inputMode === 'Link' ? 'Paste a link…' : addImageReady ? 'Say where to put it…' : 'Describe the change…'}
        placeholderTextColor="#9CA3AF"
        autoCapitalize={inputMode === 'Link' ? 'none' : 'sentences'}
        autoCorrect={inputMode !== 'Link'}
        keyboardType={inputMode === 'Link' ? 'url' : 'default'}
        editable={!inputLocked && !(inputMode === 'Link' && linking)}
        returnKeyType="send"
        onSubmitEditing={() => {
          if (inputMode === 'Link') void submitLink();
          else void send();
        }}
      />
      <Pressable
        testID={inputMode === 'Link' ? 'link-send' : 'redesign-send'}
        accessibilityRole="button"
        accessibilityLabel={inputMode === 'Link' ? 'Send link' : 'Send message'}
        style={[styles.sendButton, (inputMode === 'Link' ? linkSendDisabled : sendDisabled) && styles.sendDisabled]}
        disabled={inputMode === 'Link' ? linkSendDisabled : sendDisabled}
        onPress={() => {
          if (inputMode === 'Link') void submitLink();
          else void send();
        }}
      >
        {busy || linking ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Icon name="send" size={20} color="#FFFFFF" />
        )}
      </Pressable>
    </View>
  );

  const allInputs: Array<{ mode: InputMode; icon: IconName; label: string; testID: string }> = [
    { mode: 'Keyboard', icon: 'keyboard', label: 'Keyboard input', testID: 'mode-keyboard' },
    { mode: 'Microphone', icon: 'mic', label: 'Microphone input', testID: 'mode-microphone' },
    { mode: 'Photo', icon: 'photo', label: 'Photo input', testID: 'mode-photo' },
    { mode: 'Camera', icon: 'camera', label: 'Camera input', testID: 'mode-camera' },
    { mode: 'Link', icon: 'link', label: 'Link input', testID: 'mode-link' },
    { mode: 'Inspiration', icon: 'sparkles', label: 'Mobbin inspiration', testID: 'mode-inspiration' },
    { mode: 'OpenUi', icon: 'openui', label: 'Open UI reference', testID: 'mode-openui' },
  ];
  const inputMeta = allInputs.filter(({ mode }) => mode !== 'Inspiration' || mobbinEnabled);

  const pickInput = (mode: InputMode) => {
    setInputMode(mode);
    if (mode === 'Keyboard') {
      setTimeout(() => inputRef.current?.focus(), 50);
      return;
    }
    Keyboard.dismiss();
    if (mode === 'Photo') void attach('library');
    else if (mode === 'Camera') void attach('camera');
  };

  const inputBar = (
    <View style={styles.inputBar} testID="input-modes">
      {inputMeta.map(({ mode, icon, label, testID }) => {
        const selected = inputMode === mode;
        return (
          <Pressable
            key={mode}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            style={[styles.iconButton, styles.modeButton, selected && styles.iconButtonActive]}
            disabled={attaching && (mode === 'Photo' || mode === 'Camera')}
            onPress={() => pickInput(mode)}
          >
            <Icon name={icon} size={20} color="#FFFFFF" />
          </Pressable>
        );
      })}
    </View>
  );

  const voiceText = voiceHint(Boolean(voice), recording);
  const modeExtra =
    inputMode === 'Microphone' ? (
      <View style={styles.row}>
        {voice ? (
          <Pressable
            testID="voice-button"
            accessibilityRole="button"
            accessibilityLabel={recording ? 'Stop recording' : 'Record voice'}
            style={[
              styles.iconButton,
              recording && styles.recordActive,
              transcribing && styles.sendDisabled,
            ]}
            disabled={transcribing}
            onPress={() => void toggleVoice()}
          >
            {transcribing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Icon name={recording ? 'close' : 'mic'} size={20} color="#FFFFFF" />
            )}
          </Pressable>
        ) : null}
        {voiceText ? (
          <Text style={styles.modeHint} numberOfLines={1}>
            {voiceText}
          </Text>
        ) : null}
      </View>
    ) : inputMode === 'Inspiration' && mobbinEnabled ? (
      <MobbinSearch onSearch={searchInspiration} onChoose={chooseInspiration} />
    ) : inputMode === 'OpenUi' ? (
      <OpenUiSearch onSearch={searchOpenUiEntries} onChoose={chooseOpenUiEntry} />
    ) : null;

  const imageModeSwitch = canAddToComponent(attached) ? (
    <View style={styles.imageSwitch} testID="image-mode-switch">
      <Pressable
        testID="image-mode-reference"
        accessibilityRole="button"
        accessibilityLabel="Use as reference"
        accessibilityState={{ selected: activeImageMode === 'reference' }}
        style={[styles.imageSwitchButton, activeImageMode === 'reference' && styles.imageSwitchActive]}
        onPress={() => setImageMode('reference')}
      >
        <Text style={styles.imageSwitchText}>Reference</Text>
      </Pressable>
      <Pressable
        testID="image-mode-add"
        accessibilityRole="button"
        accessibilityLabel="Add to component"
        accessibilityState={{ selected: activeImageMode === 'add' }}
        style={[styles.imageSwitchButton, activeImageMode === 'add' && styles.imageSwitchActive]}
        onPress={() => setImageMode('add')}
      >
        <Text style={styles.imageSwitchText}>Add</Text>
      </Pressable>
    </View>
  ) : null;

  const askContent = (
    <View style={styles.toolContent} testID="ask-content" pointerEvents="box-none">
      {showSuggestions && suggestions ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.suggestionScroll}
          contentContainerStyle={styles.suggestionRow}
          testID="request-chips"
          keyboardShouldPersistTaps="handled"
        >
          {suggestions.map((chip, index) => (
            <Pressable
              key={chip}
              testID={`request-chip-${index}`}
              accessibilityRole="button"
              accessibilityLabel={chip}
              style={styles.suggestionChip}
              onPress={() => setComplaint(chip)}
            >
              <Text style={styles.suggestionText} numberOfLines={1}>
                {chip}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {chatLog}
      {imageModeSwitch}
      {attachedPreview}
      {openUiChip}
      {statusLines}
      {inputBox}
      {inputBar}
      {modeExtra}
      {statusNotice ? (
        <Text testID={`${statusNotice.kind}-status`} style={styles.status}>
          {statusNotice.text}
        </Text>
      ) : null}
    </View>
  );

  const styleContent = (
    <View style={styles.toolContent} testID="style-content" pointerEvents="box-none">
      {adjustLoading ? (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color="#A7F3D0" />
          <Text testID="adjust-loading" style={styles.status}>
            Reading {meta.name} styles…
          </Text>
        </View>
      ) : null}
      {adjustError && !adjustModel ? (
        <Text testID="adjust-error" style={styles.error}>
          {adjustError}
        </Text>
      ) : null}
      {adjustModel ? (
        <StyleControls
          model={adjustModel}
          values={adjustValues}
          onChange={applyAdjustValues}
          disabled={adjustKeeping}
        />
      ) : null}
      {adjustNotice ? (
        <Text testID="adjust-status" style={styles.status}>
          {adjustNotice}
        </Text>
      ) : null}
      {adjustError && adjustModel ? (
        <Text testID="adjust-error" style={styles.error}>
          {adjustError}
        </Text>
      ) : null}
    </View>
  );

  const adjustActionRow = (
    <View style={styles.actionRow} testID="adjust-actions">
      <Pressable
        testID="adjust-reset"
        accessibilityRole="button"
        accessibilityLabel="Reset adjustments"
        style={[styles.actionIcon, styles.discardButton, adjustKeeping && styles.sendDisabled]}
        disabled={adjustKeeping}
        onPress={resetAdjust}
      >
        <Icon name="undo" size={20} color="#FFFFFF" />
      </Pressable>
      <Pressable
        testID="adjust-discard"
        accessibilityRole="button"
        accessibilityLabel="Discard adjustments"
        style={[styles.actionIcon, styles.discardButton, adjustKeeping && styles.sendDisabled]}
        disabled={adjustKeeping}
        onPress={() => {
          resetAdjust();
          onDismiss();
        }}
      >
        <Icon name="close" size={20} color="#FFFFFF" />
      </Pressable>
      <Pressable
        testID="adjust-keep"
        accessibilityRole="button"
        accessibilityLabel="Keep adjustments"
        style={[styles.actionIcon, styles.keepButton, adjustKeeping && styles.sendDisabled]}
        disabled={adjustKeeping}
        onPress={() => {
          void keepAdjustChanges();
        }}
      >
        {adjustKeeping ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Icon name="keep" size={20} color="#FFFFFF" />
        )}
      </Pressable>
    </View>
  );

  const scopeContent = (
    <View style={styles.toolContent} testID="scope-content" pointerEvents="box-none">
      <View style={styles.row}>
        <Text style={styles.scopeInfo}>All {instanceCount}</Text>
        {!scopeWhole && !insertOpen ? (
          <Pressable
            testID="scope-add-component"
            accessibilityRole="button"
            accessibilityLabel="Add component"
            accessibilityState={{ disabled: adjustChanges.length > 0 }}
            style={[styles.addComponentButton, adjustChanges.length > 0 && styles.sendDisabled]}
            disabled={adjustChanges.length > 0}
            onPress={() => setInsertOpen(true)}
          >
            <Text style={styles.addComponentText}>Add component</Text>
          </Pressable>
        ) : null}
        <Pressable
          testID="scope-whole-app"
          accessibilityRole="button"
          accessibilityLabel="Whole app"
          accessibilityState={{ selected: scopeWhole }}
          style={[styles.iconButton, scopeWhole && styles.iconButtonActive]}
          onPress={() => {
            setInsertOpen(false);
            setScopeWhole((open) => !open);
          }}
        >
          <Icon name="scope" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
      {!scopeWhole && insertOpen ? (
        <InsertPanel
          meta={meta}
          serverUrl={serverUrl}
          metroOrigin={metroOrigin}
          prepareVersion={prepareVersion}
          onDismiss={() => setInsertOpen(false)}
          onVersionsShowingChange={setInsertShowing}
          pickImage={pickImage}
          mobbinEnabled={mobbinEnabled}
        />
      ) : null}
      {scopeWhole ? (
        <View style={styles.row}>
          <Pressable
            testID="app-action-theme"
            accessibilityRole="button"
            accessibilityLabel="Theme"
            style={[styles.actionIcon, styles.discardButton]}
            disabled={appLoading}
            onPress={() => onAppAction?.('Theme')}
          >
            <Icon name="theme" size={20} color="#FFFFFF" />
          </Pressable>
          <Pressable
            testID="app-action-navigation"
            accessibilityRole="button"
            accessibilityLabel="Navigation"
            style={[styles.actionIcon, styles.discardButton]}
            disabled={appLoading}
            onPress={() => onAppAction?.('Navigation')}
          >
            <Icon name="navigation" size={20} color="#FFFFFF" />
          </Pressable>
          <Pressable
            testID="app-action-screen"
            accessibilityRole="button"
            accessibilityLabel={APP_ACTION_LABELS.Screen}
            style={[styles.addComponentButton, appLoading && styles.sendDisabled]}
            disabled={appLoading}
            onPress={() => onAppAction?.('Screen')}
          >
            <Text style={styles.addComponentText}>{APP_ACTION_LABELS.Screen}</Text>
          </Pressable>
          {appLoading ? <ActivityIndicator size="small" color="#A7F3D0" testID="app-loading" /> : null}
        </View>
      ) : null}
      {appError ? (
        <Text style={styles.error} testID="app-error">
          {appError}
        </Text>
      ) : null}
    </View>
  );

  const moreContent = (
    <View style={styles.toolContent} testID="more-content" pointerEvents="box-none">
      <View style={styles.row}>
        <Pressable
          testID="more-dock-top"
          accessibilityRole="button"
          accessibilityLabel="Move to top"
          accessibilityState={{ selected: menu.dock === 'top' }}
          style={[styles.iconButton, menu.dock === 'top' && styles.iconButtonActive]}
          onPress={() => moveDock('top')}
        >
          <Icon name="dock-top" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="more-dock-bottom"
          accessibilityRole="button"
          accessibilityLabel="Move to bottom"
          accessibilityState={{ selected: menu.dock === 'bottom' }}
          style={[styles.iconButton, menu.dock === 'bottom' && styles.iconButtonActive]}
          onPress={() => moveDock('bottom')}
        >
          <Icon name="dock-bottom" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="more-collapse"
          accessibilityRole="button"
          accessibilityLabel="Collapse menu"
          style={styles.iconButton}
          onPress={collapseMenu}
        >
          <Icon name="collapse" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="more-hide"
          accessibilityRole="button"
          accessibilityLabel="Hide menu"
          style={styles.iconButton}
          onPress={hideMenu}
        >
          <Icon name="hide" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable
          testID="swipe-toggle"
          accessibilityRole="button"
          accessibilityLabel="Swipe on"
          style={[styles.iconButton, styles.toolButtonActive]}
          onPress={() => onSwipeOff?.()}
        >
          <Icon name="swipe" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );

  const toolMeta: Array<{ tool: PillTool; icon: IconName; label: string }> = [
    { tool: 'Ask', icon: 'ask', label: 'Ask' },
    { tool: 'Style', icon: 'style', label: 'Style' },
    { tool: 'Scope', icon: 'scope', label: 'Scope' },
    { tool: 'More', icon: 'more', label: 'More' },
  ];

  const toolbar = (
    <View style={styles.toolbar} testID="pill-toolbar" pointerEvents="box-none">
      {toolMeta.map(({ tool, icon, label }) => {
        const selected = activeTool === tool;
        return (
          <Pressable
            key={tool}
            testID={`tool-${tool.toLowerCase()}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            style={[styles.toolButton, selected && styles.toolButtonActive]}
            onPress={() => handleToolPress(tool)}
          >
            <Icon name={icon} size={22} color="#FFFFFF" />
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <>
      {showingOverlay && attached && overlayLayout && overlayClipBox ? (
        <View
          pointerEvents="none"
          testID="design-overlay-clip"
          style={[
            styles.designOverlay,
            {
              left: overlayClipBox.left,
              top: overlayClipBox.top,
              width: overlayClipBox.width,
              height: overlayClipBox.height,
              overflow: 'hidden',
            },
          ]}
        >
          <Image
            testID="design-overlay"
            source={{ uri: `data:${attached.mimeType};base64,${attached.base64}` }}
            resizeMode="cover"
            style={{
              width: overlayLayout.width,
              height: overlayLayout.height,
              opacity: overlayOpacity,
            }}
          />
        </View>
      ) : null}

      {adjustMode &&
      !kept &&
      !versionsActive &&
      !insertOpen &&
      !deleteMode &&
      activeTool !== 'Ask' &&
      menu.mode === 'pill' &&
      adjustModel?.spacingSupported
        ? resizePans.map(({ dir, pan }) => {
            const point = resizeHandlePoint(dir, frame);
            return (
              <View
                key={dir}
                testID={`resize-handle-${dir}`}
                accessibilityRole="adjustable"
                accessibilityLabel={`Resize ${dir}`}
                style={[
                  styles.resizeHit,
                  {
                    left: point.x - RESIZE_HIT / 2,
                    top: point.y - RESIZE_HIT / 2,
                  },
                ]}
                {...pan.panHandlers}
              >
                <View style={styles.resizeDot} />
              </View>
            );
          })
        : null}

      {adjustMode &&
      !kept &&
      !versionsActive &&
      !insertOpen &&
      !deleteMode &&
      activeTool !== 'Ask' &&
      menu.mode === 'pill' &&
      reorderChildren.length >= 2 ? (
        <View
          testID="reorder-surface"
          accessibilityLabel="Drag to reorder"
          style={[
            styles.reorderSurface,
            { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
          ]}
          {...reorderPan.panHandlers}
        />
      ) : null}
      {reorderDrag ? (() => {
        const target = reorderTargetIndex(reorderDrag.from, reorderDrag.pointerY, reorderBands);
        const lineY = insertionLineY(reorderDrag.from, target, reorderBands);
        return lineY !== null ? (
          <View
            pointerEvents="none"
            testID="reorder-insertion"
            style={[
              styles.reorderInsertion,
              { left: frame.left, top: lineY - 2, width: frame.width },
            ]}
          />
        ) : null;
      })() : null}

      {deleteMode && !kept && menu.mode === 'pill' ? (
        <View
          pointerEvents="none"
          testID="delete-ghost"
          style={[
            styles.deleteGhost,
            { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
          ]}
        />
      ) : null}

      {!kept && menu.mode === 'pill' ? (
        <View
          style={[styles.bottomChrome, pillAnchorStyle]}
          pointerEvents="box-none"
        >
          <Animated.View
            style={[styles.pill, { transform: [{ translateX: pillX }, { translateY: pillY }] }]}
            testID="swipe-pill"
            onLayout={(event) => setPillMeasuredHeight(Math.round(event.nativeEvent.layout.height))}
          >
            <View
              style={StyleSheet.absoluteFill}
              testID="pill-background"
              {...pillPan.panHandlers}
            />
            <View
              testID="pill-handle"
              accessibilityRole="adjustable"
              accessibilityLabel="Move Swipe menu"
              hitSlop={{ top: 12, bottom: 12, left: 40, right: 40 }}
              style={styles.grabHandle}
              {...handlePan.panHandlers}
            >
              <View style={styles.grabBar} />
            </View>
            {pillContentOrder(menu.dock)[0] === 'toolbar' ? toolbar : null}
            {deleteMode ? (
              <View style={styles.toolContent} testID="delete-row" pointerEvents="box-none">
                <View style={styles.row}>
                  <View style={[styles.actionIcon, styles.deleteActive]}>
                    <Icon name="delete" size={20} color="#FFFFFF" />
                  </View>
                  <Pressable
                    testID="delete-undo"
                    accessibilityRole="button"
                    accessibilityLabel="Undo"
                    style={[styles.actionIcon, styles.discardButton]}
                    onPress={() => {
                      setDeleteMode(false);
                      setDeleteError(null);
                    }}
                  >
                    <Icon name="undo" size={20} color="#FFFFFF" />
                  </Pressable>
                  <Pressable
                    testID="delete-keep"
                    accessibilityRole="button"
                    accessibilityLabel="Keep"
                    style={[styles.actionIcon, styles.keepButton, deleteKeeping && styles.sendDisabled]}
                    disabled={deleteKeeping}
                    onPress={() => void keepDeleteChanges()}
                  >
                    {deleteKeeping ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Icon name="keep" size={20} color="#FFFFFF" />
                    )}
                  </Pressable>
                </View>
                {deleteError ? (
                  <Text testID="delete-error" style={styles.error}>
                    {deleteError}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {!deleteMode && activeTool === 'Ask' ? askContent : null}
            {!deleteMode && activeTool === 'Style' ? styleContent : null}
            {!deleteMode && activeTool === 'Scope' ? scopeContent : null}
            {!deleteMode && activeTool === 'More' ? moreContent : null}
            {!deleteMode && activeTool !== 'Ask' && adjustChanges.length > 0 ? adjustActionRow : null}
            {pillContentOrder(menu.dock)[0] === 'content' ? toolbar : null}
          </Animated.View>
        </View>
      ) : null}

      {!kept && versionsActive && menu.mode === 'pill' ? (
        <View
          style={[
            styles.stripWrap,
            menu.dock === 'top'
              ? { top: topInset + pillMeasuredHeight + 6 }
              : { bottom: bottomOffset(keyboardHeight) },
          ]}
          pointerEvents="box-none"
        >
          <View style={styles.strip} testID="swipe-strip" {...stripPan.panHandlers}>
            <View style={styles.stripNav}>
              <Pressable
                testID="swipe-prev"
                accessibilityRole="button"
                accessibilityLabel="Previous version"
                style={styles.stripArrowButton}
                onPress={() => move(-1)}
              >
                <Icon name="chevron-up" size={22} color="#FFFFFF" />
              </Pressable>
              <View style={styles.stripLabelWrap}>
                <Text testID="swipe-label" style={styles.stripLabel} numberOfLines={1}>
                  {stripLabel(preview)}
                </Text>
                <Text testID="swipe-first-ready" style={styles.stripSub} numberOfLines={1}>
                  {firstReadyText(firstReadyMs) ?? ' '}
                </Text>
              </View>
              <Pressable
                testID="swipe-next"
                accessibilityRole="button"
                accessibilityLabel="Next version"
                style={styles.stripArrowButton}
                onPress={() => move(1)}
              >
                <Icon name="chevron-down" size={22} color="#FFFFFF" />
              </Pressable>
            </View>
            <View style={styles.stripActions}>
              <Pressable
                testID="swipe-more"
                accessibilityRole="button"
                accessibilityLabel="More like this"
                style={[styles.actionButton, styles.moreButton, preview.status !== 'ready' && styles.sendDisabled]}
                disabled={preview.status !== 'ready'}
                onPress={moreLikeThis}
              >
                <Icon name="ask" size={20} color="#A7F3D0" />
              </Pressable>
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
                style={[styles.actionButton, styles.keepButton, keeping && styles.sendDisabled]}
                disabled={keeping}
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
        </View>
      ) : null}

      {kept && preview.kept && !diffOpen ? (
        <View style={[styles.keptCard, { bottom: bottomOffset(keyboardHeight) }]} testID="swipe-kept">
          <View style={styles.keptActions}>
            <Text style={styles.keptTitle} numberOfLines={1} testID="kept-title">
              Kept {preview.kept.file}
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
          {preview.kept.tokenUsage && preview.kept.tokenUsage.total > 0 ? (
            <Text style={styles.keptTokens} numberOfLines={1} testID="kept-token-usage">
              {preview.kept.tokenUsage.fromTheme} of {preview.kept.tokenUsage.total} values from your theme
            </Text>
          ) : null}
          {preview.kept.pullRequest ? (
            <Text
              style={preview.kept.pullRequest.ok ? styles.keptTokens : styles.keptPullRequestError}
              numberOfLines={2}
              testID="kept-pull-request"
            >
              {preview.kept.pullRequest.ok
                ? `Added to pull request #${preview.kept.pullRequest.number}`
                : preview.kept.pullRequest.error}
            </Text>
          ) : null}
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
    </>
  );
}

const styles = StyleSheet.create({
  bottomChrome: {
    position: 'absolute',
    left: PILL_INSET,
    right: PILL_INSET,
    zIndex: 30,
  },
  stripWrap: {
    position: 'absolute',
    left: PILL_INSET,
    right: PILL_INSET,
    zIndex: 30,
  },
  pill: {
    padding: 8,
    borderRadius: 24,
    backgroundColor: PANEL,
    gap: 8,
  },
  grabHandle: {
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#4B5563',
  },
  toolContent: {
    gap: 6,
    paddingHorizontal: 2,
  },
  toolbar: {
    flexDirection: 'row',
    gap: 8,
  },
  toolButton: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: '#1F2937',
  },
  toolButtonActive: {
    backgroundColor: '#FF5A1F',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  // Seven inputs (with Mobbin) are wider than the row on 375-point phones, so they may shrink a little.
  modeButton: {
    flexShrink: 1,
  },
  iconButtonActive: {
    backgroundColor: '#FF5A1F',
  },
  recordActive: {
    backgroundColor: '#B91C1C',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 6,
    paddingRight: 2,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
  },
  inputThumb: {
    width: 30,
    height: 30,
    borderRadius: 8,
  },
  inputChip: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    backgroundColor: '#E5E7EB',
  },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 14,
    color: '#111827',
  },
  sendButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: '#FF5A1F',
  },
  sendDisabled: {
    opacity: 0.5,
  },
  modeHint: {
    flexShrink: 1,
    color: '#9CA3AF',
    fontSize: 12,
  },
  suggestionScroll: {
    flexGrow: 0,
  },
  suggestionRow: {
    flexDirection: 'row',
    gap: 6,
    paddingRight: 6,
  },
  suggestionChip: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: '#1F2937',
  },
  suggestionText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '600',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  status: {
    flexShrink: 1,
    color: '#9CA3AF',
    fontSize: 12,
  },
  warming: {
    flexShrink: 1,
    color: '#FDE68A',
    fontSize: 12,
  },
  error: {
    flexShrink: 1,
    color: '#FCA5A5',
    fontSize: 12,
  },
  retry: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#374151',
  },
  chat: {
    maxHeight: 64,
  },
  chatContent: {
    gap: 6,
    paddingVertical: 2,
  },
  bubble: {
    maxWidth: '92%',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    gap: 6,
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: '#FF5A1F',
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#1F2937',
  },
  userText: {
    color: '#FFFFFF',
    fontSize: 12,
  },
  assistantText: {
    color: '#E5E7EB',
    fontSize: 12,
  },
  bubbleImage: {
    width: 40,
    height: 40,
    borderRadius: 8,
  },
  imageSwitch: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 12,
    backgroundColor: '#1F2937',
    gap: 3,
  },
  imageSwitchButton: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  imageSwitchActive: {
    backgroundColor: '#FF5A1F',
  },
  imageSwitchText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  attachedBlock: {
    gap: 4,
  },
  attachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  attachedThumb: {
    width: 36,
    height: 36,
    borderRadius: 8,
  },
  attachedText: {
    flex: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  attachedRemove: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  focusBlock: {
    gap: 6,
  },
  focusQuestion: {
    flex: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  focusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  focusChip: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#1F2937',
  },
  focusChipActive: {
    backgroundColor: '#FF5A1F',
  },
  focusChipText: {
    color: '#D1D5DB',
    fontSize: 12,
    fontWeight: '700',
  },
  focusChipTextActive: {
    color: '#FFFFFF',
  },
  overlayControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overlayToggle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  overlayPercent: {
    width: 36,
    color: '#D1D5DB',
    fontSize: 12,
    textAlign: 'right',
  },
  matchButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#FF5A1F',
  },
  matchText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  addComponentButton: {
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  addComponentText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  scopeInfo: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  actionIcon: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  discardButton: {
    backgroundColor: '#374151',
  },
  keepButton: {
    backgroundColor: '#FF5A1F',
  },
  reorderSurface: {
    position: 'absolute',
    zIndex: 12,
  },
  reorderInsertion: {
    position: 'absolute',
    zIndex: 16,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#FF5A1F',
  },
  deleteGhost: {
    position: 'absolute',
    zIndex: 25,
    borderRadius: 6,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: '#FF5A1F',
    backgroundColor: 'rgba(250, 250, 249, 0.86)',
  },
  deleteActive: {
    backgroundColor: '#DC2626',
  },
  resizeHit: {
    position: 'absolute',
    zIndex: 15,
    width: RESIZE_HIT,
    height: RESIZE_HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resizeDot: {
    width: 14,
    height: 14,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: '#FF5A1F',
  },
  designOverlay: {
    position: 'absolute',
    zIndex: 5,
  },
  strip: {
    height: STRIP_HEIGHT,
    padding: 8,
    borderRadius: 18,
    backgroundColor: PANEL,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  stripNav: {
    height: STRIP_ROW_HEIGHT,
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
  stripLabelWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  stripLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  stripSub: {
    height: 14,
    color: '#9CA3AF',
    fontSize: 11,
    fontWeight: '600',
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
  moreButton: {
    backgroundColor: '#1F2937',
  },
  keptCard: {
    position: 'absolute',
    left: 10,
    right: 10,
    zIndex: 30,
    padding: 8,
    paddingLeft: 14,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: 4,
  },
  keptTokens: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '600',
  },
  keptPullRequestError: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
  },
  keptTitle: {
    flex: 1,
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
  keptActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
    color: '#FFFFFF',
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
    color: '#D1D5DB',
    fontSize: 11,
    fontFamily: 'Menlo',
  },
});
