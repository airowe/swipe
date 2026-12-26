import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, TextInput, View, useWindowDimensions } from 'react-native';
import { buildAdjustChanges } from '../../shared/adjust';
import type { AppAction } from '../../shared/app';
import { AdjustActions, StyleToolContent } from './AdjustContent';
import { AskInputBox, InputModeBar, InputModeExtra, RequestChips } from './AskComposer';
import { usePreviewAnnouncements } from './announce';
import { AttachedPreview, ImageModeSwitch, OpenUiChip } from './AskReference';
import { AskStatusLines, AskStatusNotice, type StatusNotice } from './AskStatus';
import { keepDelete } from './adjustClient';
import {
  boundMessageImages,
  emptyChatSession,
  lastMessageId,
  lastRequest,
  recordRequest,
  sentHistory,
  sessionVersions,
  type ChatMessage,
  type ChatSession,
} from './chatSession';
import { ChatLog } from './ChatLog';
import { DeleteRow } from './DeleteRow';
import { aspectMatches, overlayBox, overlayClip, overlayShowing, type OverlayFrame } from './designOverlay';
import { DeleteGhost, DesignOverlay, ReorderInsertion, ReorderSurface, ResizeHandles } from './FrameOverlays';
import { withImageFocus, type ImageFocus } from './imageFocus';
import { modeAfterTranscription, type InputMode } from './inputModes';
import { DiffSheet, KeptCard } from './KeptResult';
import { fetchLinkScreenshot, linkHost, parseLinkMessage } from './linkClient';
import { createLoadOrder } from './loadOrder';
import { topSafeInset, useReduceMotion } from './menuHooks';
import { useMenuState, type ChromeInfo } from './menuState';
import { fetchMobbinImage, searchMobbin, type MobbinPlatform, type MobbinSearchScreen } from './mobbinClient';
import { MoreContent } from './MoreContent';
import { askOpenUiChip, askOpenUiPayload, askOpenUiReducer } from './askOpenUi';
import { searchOpenUi, type OpenUiSearchEntry, type OpenUiSearchInput } from './openUiClient';
import type { OnDeviceAssistant } from './onDevice';
import {
  bottomOffset,
  cleanTranscript,
  errorMessage,
  firstReadyText,
  repeatRequest,
  transcriptionNotice,
} from './panelText';
import { initialPillState, pillReducer, type PillTool } from './pillState';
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
  fetchSwipeToken,
  keepVersion,
  referencePayload,
  streamRedesign,
  type PoolStatus,
  type VersionPayload,
} from './redesignClient';
import {
  STRIP_GAP,
  adjustSurfacesShown,
  askGates,
  canSwipeVersions,
  chromeCoverHeight,
  pillBottomOffset,
  pillContentMaxHeight,
  showRequestChips,
} from './redesignPanelLayout';
import { panelStyles } from './redesignPanelStyles';
import { canAddToComponent, effectiveImageMode, type ImageMode, type ReferenceImage } from './referenceImage';
import { getLastProps, resetComponent, swapComponent } from './registry';
import { ScopeContent } from './ScopeContent';
import { PillToolbar, SwipePill } from './SwipePill';
import type { SwipeImpl, SwipeMeta } from './types';
import { useAdjustGestures } from './useAdjustGestures';
import { useAdjustSession } from './useAdjustSession';
import { useBackButton } from './useBackButton';
import { useKeyboardHeight } from './useKeyboardHeight';
import type { InstanceFrame } from './scrollIntoView';
import { deletedFrames } from './usage';
import { usePillDrag } from './usePillDrag';
import { usePoolStatus } from './usePoolStatus';
import { VersionStrip } from './VersionStrip';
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
  onDeleted?: () => void;
  onPillExpandedChange?: (expanded: boolean) => void;
  instanceCount?: number;
  deleteSignal?: number;
  usage?: string;
  otherFrames?: readonly InstanceFrame[];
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

// The panel for a selected component. It holds the session state (the Ask chat
// and its versions, the Style adjustments, delete and scope) and wires the pill,
// the version strip, the kept card and the layers over the component's frame.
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
  onDeleted,
  onPillExpandedChange,
  instanceCount = 1,
  deleteSignal = 0,
  usage,
  otherFrames = [],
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
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  usePreviewAnnouncements(preview, 'versions');
  const [firstReadyMs, setFirstReadyMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(chat.messages);
  const [history, setHistory] = useState<string[]>(chat.history);
  const [carriedVersions, setCarriedVersions] = useState<VersionPayload[]>(chat.versions);
  const [attached, setAttached] = useState<ReferenceImage | null>(null);
  const [openUi, dispatchOpenUi] = useReducer(askOpenUiReducer, null);
  const [attaching, setAttaching] = useState(false);
  const [imageLoads] = useState(createLoadOrder);
  const [overlayVisible, setOverlayVisible] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const keyboardHeight = useKeyboardHeight();
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const [linking, setLinking] = useState(false);
  const [statusNotice, setStatusNotice] = useState<StatusNotice | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [pillMeasuredHeight, setPillMeasuredHeight] = useState(0);
  const [pill, pillDispatch] = useReducer(pillReducer, initialPillState);
  const menu = useMenuState();
  const reduceMotion = useReduceMotion();
  const [inAdjust, setInAdjust] = useState(true);
  const [scopeWhole, setScopeWhole] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertShowing, setInsertShowing] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [deleteKeeping, setDeleteKeeping] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteSignalRef = useRef(deleteSignal);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const askOpen = pill.active === 'Ask';
  const expanded = pill.active !== null;

  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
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
  const implsRef = useRef<Map<number, SwipeImpl>>(new Map());
  const runIdRef = useRef(0);
  const closedRef = useRef(false);
  const stopRecordingRef = useRef<(() => void) | null>(null);

  const commit = useCallback((action: PreviewAction): PreviewState => {
    const next = previewReducer(stateRef.current, action);
    stateRef.current = next;
    dispatch(action);
    return next;
  }, []);

  const {
    model: adjustModel,
    loading: adjustLoading,
    error: adjustError,
    values: adjustValues,
    notice: adjustNotice,
    keeping: adjustKeeping,
    modeRef: adjustModeRef,
    modelRef: adjustModelRef,
    valuesRef: adjustValuesRef,
    applyValues: applyAdjustValues,
    clearPreview: clearAdjustPreview,
    clearValues: clearAdjustValues,
    reset: resetAdjust,
    loadModel: loadAdjustModel,
    keep: keepAdjustChanges,
  } = useAdjustSession({ meta, serverUrl, metroOrigin, prepareVersion, onAdjustShown, commit });

  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
      runIdRef.current += 1;
      stopRecordingRef.current?.();
      if (stateRef.current.status !== 'kept') resetComponent(meta.id);
    };
  }, [meta.id]);

  const addMessage = useCallback((role: ChatMessage['role'], text: string, imageUri?: string) => {
    messageIdRef.current += 1;
    const message: ChatMessage = { id: messageIdRef.current, role, text, imageUri };
    messagesRef.current = boundMessageImages([...messagesRef.current, message]);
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

  const topInset = topSafeInset();
  const bottomPillBottom = pillBottomOffset(keyboardHeight, versionsActive, fontScale);
  const contentMaxHeight = pillContentMaxHeight({
    windowHeight,
    topInset,
    keyboardHeight,
    versionsActive,
    fontScale,
  });
  const chromeVisible = menu.mode === 'pill' && !kept;
  const chromeHeight = chromeCoverHeight(chromeVisible, pillMeasuredHeight, versionsActive, fontScale);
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

  const { pool, unreachable } = usePoolStatus(serverUrl, metroOrigin, onServerUrlChange);
  const poolRef = useRef<PoolStatus | null>(pool);
  poolRef.current = pool;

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
    if (closedRef.current) return;
    const history = fresh ? [] : sentHistory(messagesRef.current);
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
          commit({ type: 'done', jobId: event.jobId, dropped: event.dropped, failureReason: event.failureReason });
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
    const mayShow = imageLoads.start();
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const image = await fetchLinkScreenshot(serverUrl, link.url, token ?? undefined);
      const shown = mayShow();
      if (shown) {
        setAttached(image);
        setImageFocus(null);
        setOverlayVisible(true);
        setOverlayOpacity(0.5);
        onVersionShownRef.current();
      }
      const host = linkHost(link.url);
      console.log(`[swipe] link screenshot ready for ${host}`);
      if (!link.rest && !shown) {
        if (textOverride === undefined) setComplaint('');
        setStatusNotice(null);
        return true;
      }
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
  }, [addMessage, complaint, imageLoads, imageMode, linking, metroOrigin, runJob, serverUrl]);

  const attach = useCallback(
    async (source: 'library' | 'camera') => {
      if (!pickImage || attaching) return;
      setAttaching(true);
      setStatusNotice(null);
      const mayShow = imageLoads.start();
      try {
        const image = await pickImage(source);
        if (image && mayShow()) {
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
    [attaching, imageLoads, pickImage, serverUrl],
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
      const mayShow = imageLoads.start();
      let image: ReferenceImage;
      try {
        const token = await fetchSwipeToken(metroOrigin);
        image = await fetchMobbinImage(serverUrl, screen.id, token ?? undefined);
      } catch (error) {
        throw new Error(errorMessage(error, serverUrl));
      }
      if (!mayShow()) return;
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
    [addMessage, imageLoads, metroOrigin, serverUrl],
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
        if (started && closedRef.current) {
          await voice.stop();
        } else if (started) {
          stopRecordingRef.current = () => void voice.stop().catch(() => {});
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
    stopRecordingRef.current = null;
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

  const retry = useCallback(() => {
    const failed = repeatRequest(lastRequestRef.current);
    void send(complaint.trim() || !failed ? undefined : failed);
  }, [complaint, send]);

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
    clearAdjustValues();
    loadAdjustModel();
  }, [adjustModeRef, clearAdjustValues, commit, inAdjust, loadAdjustModel, meta.id]);

  const enterAskMode = useCallback(() => {
    if (!inAdjust) return;
    adjustModeRef.current = false;
    clearAdjustPreview();
    clearAdjustValues();
    setInAdjust(false);
  }, [adjustModeRef, clearAdjustPreview, clearAdjustValues, inAdjust]);

  const canSwipe = canSwipeVersions(preview);

  const { pillX, pillY, pillPan, handlePan, moveDock, collapseMenu, hideMenu } = usePillDrag({
    menu,
    reduceMotion,
    pillHeight: pillMeasuredHeight,
    pillBottom: bottomPillBottom,
  });

  const { resizePans, reorderChildren, reorderLabels, moveChildDown, reorderBands, reorderDrag, reorderPan } = useAdjustGestures({
    frame,
    model: adjustModel,
    values: adjustValues,
    modelRef: adjustModelRef,
    valuesRef: adjustValuesRef,
    applyValues: applyAdjustValues,
  });

  const warming = pool !== null && !pool.ready;
  const mobbinEnabled = pool?.mobbin === true;
  useEffect(() => {
    if (!mobbinEnabled && inputMode === 'Inspiration') setInputMode('Keyboard');
  }, [inputMode, mobbinEnabled]);
  const busy = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const focusChosen = !focusNeeded || imageFocus !== null;
  const addImageReady = activeImageMode === 'add';
  const { inputLocked, sendDisabled, linkSendDisabled } = askGates({
    status: preview.status,
    warming,
    linking,
    recording,
    transcribing,
    complaint,
    linkInput,
    addImageReady,
    focusChosen,
  });
  const showSuggestions = showRequestChips({
    suggestions,
    askOpen,
    inputMode,
    complaint,
    messageCount: messages.length,
    readyCount,
    kept,
  });
  const matchDisabled = !focusChosen;

  const keepDeleteChanges = async () => {
    if (deleteKeeping) return;
    setDeleteKeeping(true);
    setDeleteError(null);
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await keepDelete(
        { serverUrl, relativeFile: meta.relativeFile, name: meta.name, ...(usage ? { usage } : {}), ...(token ? { token } : {}) },
        fetch,
      );
      setDeleteMode(false);
      onDeleted?.();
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

  const goBack = () => {
    if (diffOpen) setDiffOpen(false);
    else if (kept) onDismiss();
    else if (keeping || adjustKeeping || deleteKeeping) return;
    else if (deleteMode) {
      setDeleteMode(false);
      setDeleteError(null);
    } else if (expanded) pillDispatch({ type: 'collapse' });
    else if (versionsActive) discard();
    else onDismiss();
  };
  useBackButton(kept || menu.mode !== 'hidden' ? goBack : null);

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

  const submitInput = () => {
    if (inputMode === 'Link') void submitLink();
    else void send();
  };

  const overlayLayout = overlayEligible && attached ? overlayBox(frame, attached) : null;
  const overlayClipBox = overlayEligible && attached && overlayLayout ? overlayClip(frame, overlayLayout) : null;
  const activeTool = pill.active;
  const pillAnchorStyle = menu.dock === 'top' ? { top: topInset } : { bottom: bottomPillBottom };
  const stripPositionStyle =
    menu.dock === 'top'
      ? { top: topInset + pillMeasuredHeight + STRIP_GAP }
      : { bottom: bottomOffset(keyboardHeight) };
  const pillShowing = menu.mode === 'pill';
  const adjustSurfaces = adjustSurfacesShown({
    adjustMode,
    kept,
    versionsActive,
    insertOpen,
    deleteMode,
    activeTool,
    pillShowing,
  });
  const openUiLabel = askOpenUiChip(openUi);

  const askContent = (
    <View style={panelStyles.toolContent} testID="ask-content" pointerEvents="box-none">
      {showSuggestions && suggestions ? <RequestChips suggestions={suggestions} onChoose={setComplaint} /> : null}
      <ChatLog messages={messages} />
      {canAddToComponent(attached) ? <ImageModeSwitch mode={activeImageMode} onChange={setImageMode} /> : null}
      {attached && activeImageMode === 'reference' ? (
        <AttachedPreview
          image={attached}
          focusNeeded={focusNeeded}
          imageFocus={imageFocus}
          onFocusChange={setImageFocus}
          matchDisabled={matchDisabled}
          onMatch={matchThis}
          overlayVisible={overlayVisible}
          onToggleOverlay={() => setOverlayVisible((visible) => !visible)}
          overlayOpacity={overlayOpacity}
          onOpacityChange={setOverlayOpacity}
          onRemove={removeImage}
        />
      ) : null}
      {openUiLabel ? <OpenUiChip label={openUiLabel} onRemove={() => dispatchOpenUi({ type: 'remove' })} /> : null}
      <AskStatusLines
        pool={pool}
        preview={preview}
        relativeFile={meta.relativeFile}
        unreachable={unreachable}
        notice={notice}
        onRetry={retry}
      />
      <AskInputBox
        inputRef={inputRef}
        inputMode={inputMode}
        attached={attached}
        complaint={complaint}
        onComplaintChange={setComplaint}
        linkInput={linkInput}
        onLinkInputChange={setLinkInput}
        addImageReady={addImageReady}
        inputLocked={inputLocked}
        sendDisabled={sendDisabled}
        linkSendDisabled={linkSendDisabled}
        busy={busy}
        linking={linking}
        onSubmit={submitInput}
      />
      <InputModeBar inputMode={inputMode} mobbinEnabled={mobbinEnabled} attaching={attaching} onPick={pickInput} />
      <InputModeExtra
        inputMode={inputMode}
        voiceAvailable={Boolean(voice)}
        recording={recording}
        transcribing={transcribing}
        onToggleVoice={() => void toggleVoice()}
        mobbinEnabled={mobbinEnabled}
        onSearchInspiration={searchInspiration}
        onChooseInspiration={chooseInspiration}
        onSearchOpenUi={searchOpenUiEntries}
        onChooseOpenUi={chooseOpenUiEntry}
      />
      <AskStatusNotice notice={statusNotice} />
    </View>
  );

  return (
    <>
      {showingOverlay && attached && overlayLayout && overlayClipBox ? (
        <DesignOverlay image={attached} layout={overlayLayout} clip={overlayClipBox} opacity={overlayOpacity} />
      ) : null}

      {adjustSurfaces && adjustModel?.spacingSupported ? <ResizeHandles frame={frame} pans={resizePans} /> : null}

      {adjustSurfaces && reorderChildren.length >= 2 ? (
        <ReorderSurface
          frame={frame}
          panHandlers={reorderPan.panHandlers}
          labels={reorderLabels}
          onMoveDown={moveChildDown}
        />
      ) : null}
      {reorderDrag ? (
        <ReorderInsertion frame={frame} bands={reorderBands} from={reorderDrag.from} pointerY={reorderDrag.pointerY} />
      ) : null}

      {deleteMode && !kept && pillShowing
        ? deletedFrames(frame, usage, otherFrames).map((going, index) => <DeleteGhost key={index} frame={going} />)
        : null}

      {!kept && pillShowing ? (
        <SwipePill
          dock={menu.dock}
          onMoveDock={moveDock}
          anchorStyle={pillAnchorStyle}
          pillX={pillX}
          pillY={pillY}
          contentMaxHeight={contentMaxHeight}
          onHeightChange={setPillMeasuredHeight}
          backgroundPanHandlers={pillPan.panHandlers}
          handlePanHandlers={handlePan.panHandlers}
          toolbar={<PillToolbar activeTool={activeTool} onPress={handleToolPress} />}
        >
          {deleteMode ? (
            <DeleteRow
              keeping={deleteKeeping}
              error={deleteError}
              onUndo={() => {
                setDeleteMode(false);
                setDeleteError(null);
              }}
              onKeep={() => void keepDeleteChanges()}
            />
          ) : null}
          {!deleteMode && activeTool === 'Ask' ? askContent : null}
          {!deleteMode && activeTool === 'Style' ? (
            <StyleToolContent
              componentName={meta.name}
              loading={adjustLoading}
              error={adjustError}
              model={adjustModel}
              values={adjustValues}
              onChange={applyAdjustValues}
              keeping={adjustKeeping}
              notice={adjustNotice}
            />
          ) : null}
          {!deleteMode && activeTool === 'Scope' ? (
            <ScopeContent
              meta={meta}
              serverUrl={serverUrl}
              metroOrigin={metroOrigin}
              prepareVersion={prepareVersion}
              pickImage={pickImage}
              mobbinEnabled={mobbinEnabled}
              instanceCount={instanceCount}
              scopeWhole={scopeWhole}
              onToggleWhole={() => {
                setInsertOpen(false);
                setScopeWhole((open) => !open);
              }}
              insertOpen={insertOpen}
              insertBlocked={adjustChanges.length > 0}
              onInsertOpenChange={setInsertOpen}
              onInsertShowingChange={setInsertShowing}
              appLoading={appLoading}
              appError={appError}
              onAppAction={onAppAction}
            />
          ) : null}
          {!deleteMode && activeTool === 'More' ? (
            <MoreContent
              dock={menu.dock}
              onMoveDock={moveDock}
              onCollapse={collapseMenu}
              onHide={hideMenu}
              onSwipeOff={onSwipeOff}
            />
          ) : null}
          {!deleteMode && activeTool !== 'Ask' && adjustChanges.length > 0 ? (
            <AdjustActions
              keeping={adjustKeeping}
              onReset={resetAdjust}
              onDiscard={() => {
                resetAdjust();
                onDismiss();
              }}
              onKeep={() => {
                void keepAdjustChanges();
              }}
            />
          ) : null}
        </SwipePill>
      ) : null}

      {!kept && versionsActive && pillShowing ? (
        <VersionStrip
          positionStyle={stripPositionStyle}
          label={stripLabel(preview)}
          firstReady={firstReadyText(firstReadyMs) ?? ' '}
          canSwipe={canSwipe}
          onMove={move}
          moreDisabled={preview.status !== 'ready'}
          onMore={moreLikeThis}
          keeping={keeping}
          onDiscard={discard}
          onKeep={() => {
            void keep();
          }}
        />
      ) : null}

      {kept && preview.kept && !diffOpen ? (
        <KeptCard
          kept={preview.kept}
          bottom={bottomOffset(keyboardHeight)}
          onViewDiff={() => setDiffOpen(true)}
          onDone={onDismiss}
        />
      ) : null}

      {kept && preview.kept && diffOpen ? <DiffSheet kept={preview.kept} onClose={() => setDiffOpen(false)} /> : null}
    </>
  );
}
