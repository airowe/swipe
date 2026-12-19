import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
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
  SHEET_COLLAPSED_HEIGHT,
  adjustSheetCap,
  dragSheetHeight,
  maxSheetHeight,
  settleSheetHeight,
  sheetExpandedHeight,
} from './bottomSheet';
import {
  buildAdjustChanges,
  initialAdjustValues,
  type AdjustChange,
  type AdjustModel,
  type AdjustValues,
} from '../../shared/adjust';
import { AdjustControls, type AdjustTab } from './AdjustControls';
import { fetchAdjustModel, keepAdjust, previewAdjust } from './adjustClient';
import {
  aspectMatches,
  overlayBox,
  overlayClip,
  overlayShowing,
  type OverlayFrame,
} from './designOverlay';
import { IMAGE_FOCUS_OPTIONS, withImageFocus, type ImageFocus } from './imageFocus';
import { INPUT_MODES, modeAfterTranscription, type InputMode } from './inputModes';
import { fetchLinkScreenshot, linkHost, parseLinkMessage } from './linkClient';
import type { OnDeviceAssistant } from './onDevice';
import { OpacitySlider } from './OpacitySlider';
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
  streamRedesign,
  type PoolStatus,
  type VersionPayload,
} from './redesignClient';
import type { ReferenceImage } from './referenceImage';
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
  onBarHeightChange: (height: number) => void;
  onOverlayVisibleChange?: (visible: boolean) => void;
  onVersionShown: () => void;
  onAdjustShown?: () => void;
  onAdjustShowingChange?: (showing: boolean) => void;
  onKeptChange?: (kept: boolean) => void;
  pickImage?: (source: 'library' | 'camera') => Promise<ReferenceImage | null>;
  voice?: VoiceRecorder;
  onDevice?: OnDeviceAssistant | null;
};

type StatusNotice = {
  kind: 'link' | 'voice';
  text: string;
};

type ChatMessage = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  imageUri?: string;
};

const SWIPE_THRESHOLD = 36;
const PANEL = '#111827';
const STRIP_HEIGHT = 110;
const STRIP_ROW_HEIGHT = 44;
const SHEET_PADDING = 12;
const SHEET_GAP = 8;
const SHEET_HANDLE_HEIGHT = 24;
const SHEET_CHROME_WITH_HANDLE = SHEET_PADDING * 2 + SHEET_HANDLE_HEIGHT + SHEET_GAP * 2;
const SHEET_CHROME_NO_HANDLE = SHEET_PADDING * 2 + SHEET_GAP;
const SIZE_HANDLE = 28;
const MIN_ADJUST_WIDTH = 40;
const MIN_ADJUST_HEIGHT = 24;
const PANEL_MODES = ['Ask', 'Adjust'] as const;

export function RedesignPanel({
  meta,
  frame,
  serverUrl,
  metroOrigin,
  onServerUrlChange,
  prepareVersion,
  onDismiss,
  onVersionsShowingChange,
  onBarHeightChange,
  onOverlayVisibleChange,
  onVersionShown,
  onAdjustShown,
  onAdjustShowingChange,
  onKeptChange,
  pickImage,
  voice,
  onDevice,
}: RedesignPanelProps) {
  const [complaint, setComplaint] = useState('');
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  const [linkInput, setLinkInput] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('Type');
  const [sheetOpen, setSheetOpen] = useState(true);
  const [diffOpen, setDiffOpen] = useState(false);
  const [imageFocus, setImageFocus] = useState<ImageFocus | null>(null);
  const [pool, setPool] = useState<PoolStatus | null>(null);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [preview, dispatch] = useReducer(previewReducer, initialState);
  const [firstReadyMs, setFirstReadyMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attached, setAttached] = useState<ReferenceImage | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [linking, setLinking] = useState(false);
  const [statusNotice, setStatusNotice] = useState<StatusNotice | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [sheetScrollHeight, setSheetScrollHeight] = useState(0);
  const [sheetFooterHeight, setSheetFooterHeight] = useState(0);
  const [sheetMeasuredHeight, setSheetMeasuredHeight] = useState(0);
  const [panelMode, setPanelMode] = useState<(typeof PANEL_MODES)[number]>('Ask');
  const [adjustModel, setAdjustModel] = useState<AdjustModel | null>(null);
  const [adjustLoading, setAdjustLoading] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustValues, setAdjustValues] = useState<AdjustValues>(initialAdjustValues);
  const [adjustTab, setAdjustTab] = useState<AdjustTab>('Color');
  const [adjustNotice, setAdjustNotice] = useState<string | null>(null);
  const [adjustKeeping, setAdjustKeeping] = useState(false);
  const [reorderDragging, setReorderDragging] = useState(false);

  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const poolRef = useRef<PoolStatus | null>(pool);
  poolRef.current = pool;
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const attachedRef = useRef<ReferenceImage | null>(attached);
  attachedRef.current = attached;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const imageFocusRef = useRef<ImageFocus | null>(imageFocus);
  imageFocusRef.current = imageFocus;
  const messageIdRef = useRef(0);
  const lastRequestRef = useRef<string | null>(null);
  const chatRef = useRef<ScrollViewInstance>(null);
  const adjustModeRef = useRef(false);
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
  const adjustMode = panelMode === 'Adjust';
  const focusNeeded = attached !== null && !aspectMatches(frame, attached);
  const overlayEligible = attached !== null && !focusNeeded;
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

  const showing = versionsShowing(preview);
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
    setSheetOpen(!versionsActive);
  }, [versionsActive]);

  const windowHeight = Dimensions.get('window').height;
  const availableAboveChrome =
    windowHeight - bottomOffset(keyboardHeight) - (versionsActive ? STRIP_HEIGHT + 6 : 0) - 40;
  const sheetCap = Math.max(160, Math.min(maxSheetHeight(windowHeight), availableAboveChrome));
  const adjustCap = adjustSheetCap(windowHeight, keyboardHeight);
  const naturalSheetHeight =
    (versionsActive ? SHEET_CHROME_WITH_HANDLE : SHEET_CHROME_NO_HANDLE) +
    sheetScrollHeight +
    sheetFooterHeight;
  const expandedHeight = sheetExpandedHeight(naturalSheetHeight, sheetCap);
  const sheetHeightAnim = useRef(new Animated.Value(SHEET_COLLAPSED_HEIGHT)).current;
  const currentSheetHeightRef = useRef(SHEET_COLLAPSED_HEIGHT);
  const dragStartHeightRef = useRef(SHEET_COLLAPSED_HEIGHT);
  const draggingSheetRef = useRef(false);
  const expandedHeightRef = useRef(expandedHeight);
  expandedHeightRef.current = expandedHeight;
  const sheetOpenRef = useRef(sheetOpen);
  sheetOpenRef.current = sheetOpen;

  useEffect(() => {
    const id = sheetHeightAnim.addListener(({ value }) => {
      currentSheetHeightRef.current = value;
    });
    return () => sheetHeightAnim.removeListener(id);
  }, [sheetHeightAnim]);

  const animateSheet = useCallback(
    (target: number) => {
      Animated.timing(sheetHeightAnim, {
        toValue: target,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    },
    [sheetHeightAnim],
  );

  useEffect(() => {
    if (!versionsActive || draggingSheetRef.current) return;
    animateSheet(sheetOpen ? expandedHeight : SHEET_COLLAPSED_HEIGHT);
  }, [versionsActive, sheetOpen, expandedHeight, animateSheet]);

  const chromeHeight = versionsActive
    ? (sheetOpen ? expandedHeight : SHEET_COLLAPSED_HEIGHT) + 6 + STRIP_HEIGHT
    : adjustMode
      ? sheetMeasuredHeight + 6
      : 0;
  useEffect(() => {
    onBarHeightChange(chromeHeight);
  }, [chromeHeight, onBarHeightChange]);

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
  }, [adjustMode, adjustTab, adjustModel]);

  const runJob = useCallback(async (
    text: string,
    image: ReferenceImage | null,
    fresh: boolean,
    clearComplaint: boolean,
  ) => {
    const history = fresh
      ? []
      : messagesRef.current.map((message) => ({ role: message.role, text: message.text }));
    const versions = fresh
      ? []
      : stateRef.current.versions.map((version) => ({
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
        ...(image ? { image: { base64: image.base64, mimeType: image.mimeType } } : {}),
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
    const text = (textOverride ?? complaint).trim();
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
      const image = imageOverride !== undefined ? imageOverride : attachedRef.current;
      if (image && !aspectMatches(frameRef.current, image) && !imageFocusRef.current) return false;
      await runJob(text, image, fresh, textOverride === undefined);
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
  }, [addMessage, complaint, linking, metroOrigin, runJob, serverUrl]);

  const attach = useCallback(
    async (source: 'library' | 'camera') => {
      if (!pickImage || attaching) return;
      setAttaching(true);
      try {
        const image = await pickImage(source);
        if (image) {
          setAttached(image);
          setImageFocus(null);
          setOverlayVisible(true);
          setOverlayOpacity(0.5);
          onVersionShownRef.current();
        }
      } finally {
        setAttaching(false);
      }
    },
    [attaching, pickImage],
  );

  const removeImage = useCallback(() => {
    setAttached(null);
    setImageFocus(null);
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
      commit({ type: 'keepDone', file: result.file, diff: result.diff });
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
          });
          if (seq !== previewSeqRef.current || !adjustModeRef.current) return;
          if (impl) {
            swapComponent(meta.id, impl, meta.signature);
            refreshAdjustFrame();
          }
          setAdjustNotice(
            result.unsupported.length > 0
              ? 'Previewed the literal values. Keep will ask Nexus for the rest.'
              : null,
          );
        } else {
          const reason = result.unsupported[0]?.reason ?? 'the change cannot be previewed';
          setAdjustNotice(
            `Live preview isn't available: ${reason} Keep will ask Nexus for the exact values.`,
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

  const enterAdjustMode = useCallback(() => {
    runIdRef.current += 1;
    implsRef.current = new Map();
    resetComponent(meta.id);
    commit({ type: 'discard' });
    setFirstReadyMs(null);
    setNotice(null);
    setDiffOpen(false);
    setPanelMode('Adjust');
    adjustModeRef.current = true;
    setAdjustNotice(null);
    setAdjustError(null);
    adjustSourceRef.current = null;
    adjustValuesRef.current = initialAdjustValues();
    setAdjustValues(initialAdjustValues());
    if (adjustModel) return;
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
        if (!adjustModeRef.current) return;
        setAdjustModel(model);
      } catch (error) {
        if (!adjustModeRef.current) return;
        setAdjustError(errorMessage(error, serverUrl));
      } finally {
        setAdjustLoading(false);
      }
    })();
  }, [adjustModel, commit, meta, metroOrigin, serverUrl]);

  const enterAskMode = useCallback(() => {
    if (panelMode !== 'Adjust') return;
    adjustModeRef.current = false;
    clearAdjustPreview();
    adjustValuesRef.current = initialAdjustValues();
    setAdjustValues(initialAdjustValues());
    setAdjustNotice(null);
    setAdjustError(null);
    adjustSourceRef.current = null;
    setPanelMode('Ask');
  }, [clearAdjustPreview, panelMode]);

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
      commit({ type: 'keepDone', file: result.file, diff: result.diff });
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

  const versionsActiveRef = useRef(versionsActive);
  versionsActiveRef.current = versionsActive;
  const sheetPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          versionsActiveRef.current &&
          Math.abs(gesture.dy) > 4 &&
          Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          draggingSheetRef.current = true;
          dragStartHeightRef.current = currentSheetHeightRef.current;
        },
        onPanResponderMove: (_, gesture) => {
          if (!versionsActiveRef.current) return;
          sheetHeightAnim.setValue(
            dragSheetHeight(dragStartHeightRef.current, gesture.dy, expandedHeightRef.current),
          );
        },
        onPanResponderRelease: (_, gesture) => {
          draggingSheetRef.current = false;
          if (!versionsActiveRef.current) return;
          const target = settleSheetHeight(
            dragStartHeightRef.current,
            gesture.dy,
            gesture.vy,
            expandedHeightRef.current,
          );
          setSheetOpen(target === expandedHeightRef.current);
          animateSheet(target);
        },
        onPanResponderTerminate: () => {
          draggingSheetRef.current = false;
          animateSheet(
            sheetOpenRef.current ? expandedHeightRef.current : SHEET_COLLAPSED_HEIGHT,
          );
        },
      }),
    [animateSheet, sheetHeightAnim],
  );

  const resizeHandle = useCallback(
    (axis: 'width' | 'height') =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const model = adjustModelRef.current;
          const values = adjustValuesRef.current;
          const startRef = axis === 'width' ? widthDragStartRef : heightDragStartRef;
          const measured =
            axis === 'width' ? adjustFrameRef.current.width : adjustFrameRef.current.height;
          const declared =
            axis === 'width' ? values.width ?? model?.width?.value : values.height ?? model?.height?.value;
          startRef.current = declared ?? Math.round(measured);
        },
        onPanResponderMove: (_, gesture) => {
          const delta = axis === 'width' ? gesture.dx : gesture.dy;
          const min = axis === 'width' ? MIN_ADJUST_WIDTH : MIN_ADJUST_HEIGHT;
          const startRef = axis === 'width' ? widthDragStartRef : heightDragStartRef;
          const next = Math.max(min, Math.round(startRef.current + delta));
          applyAdjustValues({ ...adjustValuesRef.current, [axis]: next });
        },
      }),
    [applyAdjustValues],
  );
  const widthHandlePan = useMemo(() => resizeHandle('width'), [resizeHandle]);
  const heightHandlePan = useMemo(() => resizeHandle('height'), [resizeHandle]);

  const warming = pool !== null && !pool.ready;
  const busy = preview.status === 'streaming';
  const keeping = preview.status === 'keeping';
  const inputLocked = busy || keeping || kept || warming || linking || recording || transcribing;
  const focusChosen = !focusNeeded || imageFocus !== null;
  const sendDisabled = inputLocked || !complaint.trim() || !focusChosen;
  const showSuggestions =
    suggestions !== null &&
    suggestions.length > 0 &&
    panelMode === 'Ask' &&
    complaint === '' &&
    messages.length === 0 &&
    readyCount === 0 &&
    !kept;
  const linkSendDisabled = busy || keeping || kept || warming || linking || !linkInput.trim();
  const matchDisabled = !focusChosen;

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
        <Text testID="redesign-status" style={styles.status}>
          {readyCount > 0
            ? `${readyCount} version${readyCount === 1 ? '' : 's'} ready`
            : preview.question
              ? 'Reply above to continue'
              : 'No usable versions came back. Try again or reword the request.'}
          {firstReadyMs !== null ? ` · first in ${(firstReadyMs / 1000).toFixed(1)}s` : ''}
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

  const attachedPreview = attached ? (
    <View style={styles.attachedBlock} testID="attached-preview">
      <View style={styles.attachedRow}>
        <Image
          source={{ uri: `data:${attached.mimeType};base64,${attached.base64}` }}
          style={styles.attachedThumb}
        />
        <Text style={styles.attachedText} numberOfLines={1}>
          Reference image
        </Text>
        <Pressable
          testID="remove-image"
          accessibilityRole="button"
          accessibilityLabel="Remove image"
          style={styles.attachedRemove}
          onPress={removeImage}
        >
          <Text style={styles.attachedRemoveText}>×</Text>
        </Pressable>
      </View>
      {focusNeeded ? (
        <View style={styles.focusBlock} testID="image-focus">
          <Text style={styles.focusQuestion}>
            This image has a different shape from {meta.name}. What should I take from it?
          </Text>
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
          </View>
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
      ) : (
        <View style={styles.overlayControls}>
          <Pressable
            testID="overlay-toggle"
            accessibilityRole="button"
            accessibilityLabel={overlayVisible ? 'Hide overlay' : 'Show overlay'}
            style={styles.overlayToggle}
            onPress={() => setOverlayVisible((visible) => !visible)}
          >
            <Text style={styles.overlayToggleText}>{overlayVisible ? 'Hide overlay' : 'Show overlay'}</Text>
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
        </View>
      )}
    </View>
  ) : null;

  const modeSwitcher = (
    <View style={styles.segmented} testID="input-modes">
      {INPUT_MODES.map((mode) => {
        const selected = inputMode === mode;
        return (
          <Pressable
            key={mode}
            testID={`mode-${mode.toLowerCase()}`}
            accessibilityRole="button"
            accessibilityLabel={`${mode} mode`}
            accessibilityState={{ selected }}
            style={[styles.segment, selected && styles.segmentActive]}
            onPress={() => setInputMode(mode)}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>{mode}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  const inputRow = (
    <View style={styles.inputRow}>
      <TextInput
        testID="redesign-input"
        style={styles.input}
        value={complaint}
        onChangeText={setComplaint}
        placeholder="Describe the change…"
        placeholderTextColor="#9CA3AF"
        editable={!inputLocked}
        returnKeyType="send"
        onSubmitEditing={() => {
          void send();
        }}
      />
      <Pressable
        testID="redesign-send"
        accessibilityRole="button"
        accessibilityLabel="Send message"
        style={[styles.sendButton, sendDisabled && styles.sendDisabled]}
        disabled={sendDisabled}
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

  const typeContent = showSuggestions && suggestions ? (
    <View style={styles.typeBlock}>
      <View style={styles.suggestionRow} testID="request-chips">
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
      </View>
      {inputRow}
    </View>
  ) : (
    inputRow
  );

  const speakContent = (
    <View style={styles.speakRow}>
      {voice ? (
        <Pressable
          testID="voice-button"
          accessibilityRole="button"
          accessibilityLabel={recording ? 'Stop recording' : 'Record voice'}
          style={[
            styles.voiceButton,
            recording && styles.voiceActive,
            transcribing && styles.sendDisabled,
          ]}
          disabled={transcribing}
          onPress={() => void toggleVoice()}
        >
          {transcribing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.voiceButtonText}>{recording ? 'Stop recording' : 'Start recording'}</Text>
          )}
        </Pressable>
      ) : (
        <Text style={styles.modeHint}>Voice input is not available in this app.</Text>
      )}
      {voice ? (
        <Text style={styles.modeHint}>
          {recording ? 'Recording… tap to stop and transcribe.' : 'Tap to record, then stop to transcribe.'}
        </Text>
      ) : null}
    </View>
  );

  const imageContent = (
    <View style={styles.imageRow}>
      {pickImage ? (
        <>
          <Pressable
            testID="attach-photo"
            accessibilityRole="button"
            accessibilityLabel="Attach photo"
            style={[styles.modeButton, attaching && styles.sendDisabled]}
            disabled={attaching}
            onPress={() => void attach('library')}
          >
            <Text style={styles.modeButtonText}>Photo</Text>
          </Pressable>
          <Pressable
            testID="attach-camera"
            accessibilityRole="button"
            accessibilityLabel="Take photo"
            style={[styles.modeButton, attaching && styles.sendDisabled]}
            disabled={attaching}
            onPress={() => void attach('camera')}
          >
            <Text style={styles.modeButtonText}>Camera</Text>
          </Pressable>
        </>
      ) : (
        <Text style={styles.modeHint}>Images are not available in this app.</Text>
      )}
    </View>
  );

  const linkContent = (
    <View style={styles.inputRow}>
      <TextInput
        testID="link-input"
        style={styles.input}
        value={linkInput}
        onChangeText={setLinkInput}
        placeholder="Paste a link…"
        placeholderTextColor="#9CA3AF"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        editable={!busy && !keeping && !kept && !warming && !linking}
        returnKeyType="send"
        onSubmitEditing={() => {
          void submitLink();
        }}
      />
      <Pressable
        testID="link-send"
        accessibilityRole="button"
        accessibilityLabel="Send link"
        style={[styles.sendButton, linkSendDisabled && styles.sendDisabled]}
        disabled={linkSendDisabled}
        onPress={() => {
          void submitLink();
        }}
      >
        {linking ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.sendText}>Send</Text>
        )}
      </Pressable>
    </View>
  );

  const modeContent =
    inputMode === 'Type'
      ? typeContent
      : inputMode === 'Speak'
        ? speakContent
        : inputMode === 'Image'
          ? imageContent
          : linkContent;

  const panelModeSwitcher = (
    <View style={styles.segmented} testID="panel-modes">
      {PANEL_MODES.map((mode) => {
        const selected = panelMode === mode;
        return (
          <Pressable
            key={mode}
            testID={`panel-mode-${mode.toLowerCase()}`}
            accessibilityRole="button"
            accessibilityLabel={`${mode} mode`}
            accessibilityState={{ selected }}
            style={[styles.segment, selected && styles.segmentActive]}
            onPress={() => {
              if (mode === 'Adjust') enterAdjustMode();
              else enterAskMode();
            }}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>{mode}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  const adjustScrollContent = (
    <>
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
        <AdjustControls
          model={adjustModel}
          values={adjustValues}
          onChange={applyAdjustValues}
          tab={adjustTab}
          onTabChange={setAdjustTab}
          disabled={adjustKeeping}
          frameSize={{ width: frame.width, height: frame.height }}
          onReorderDragChange={setReorderDragging}
        />
      ) : null}
    </>
  );

  const adjustFooter = (
    <>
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
      <View style={styles.adjustActions}>
        <Pressable
          testID="adjust-reset"
          accessibilityRole="button"
          accessibilityLabel="Reset adjustments"
          style={[
            styles.adjustButton,
            styles.discardButton,
            (adjustKeeping || adjustChanges.length === 0) && styles.sendDisabled,
          ]}
          disabled={adjustKeeping || adjustChanges.length === 0}
          onPress={resetAdjust}
        >
          <Text style={styles.discardText}>Reset</Text>
        </Pressable>
        <Pressable
          testID="adjust-discard"
          accessibilityRole="button"
          accessibilityLabel="Discard adjustments"
          style={[styles.adjustButton, styles.discardButton, adjustKeeping && styles.sendDisabled]}
          disabled={adjustKeeping}
          onPress={() => {
            resetAdjust();
            onDismiss();
          }}
        >
          <Text style={styles.discardText}>Discard</Text>
        </Pressable>
        <Pressable
          testID="adjust-keep"
          accessibilityRole="button"
          accessibilityLabel="Keep adjustments"
          style={[
            styles.adjustButton,
            styles.keepButton,
            (adjustKeeping || adjustChanges.length === 0) && styles.sendDisabled,
          ]}
          disabled={adjustKeeping || adjustChanges.length === 0}
          onPress={() => {
            void keepAdjustChanges();
          }}
        >
          {adjustKeeping ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.keepText}>Keep</Text>
          )}
        </Pressable>
      </View>
    </>
  );

  const sheetScrollContent = (
    <>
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
      {panelModeSwitcher}
      {adjustMode ? adjustScrollContent : (
        <>
      {messages.length > 0 ? (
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
              {message.imageUri ? <Image source={{ uri: message.imageUri }} style={styles.bubbleImage} /> : null}
              <Text style={message.role === 'user' ? styles.userText : styles.assistantText}>{message.text}</Text>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {attachedPreview}
      {statusLines}
        </>
      )}
    </>
  );

  const sheetInputArea = adjustMode ? (
    adjustFooter
  ) : (
    <>
      {modeSwitcher}
      {modeContent}
      {statusNotice ? (
        <Text testID={`${statusNotice.kind}-status`} style={styles.status}>
          {statusNotice.text}
        </Text>
      ) : null}
    </>
  );

  const overlayLayout = overlayEligible && attached ? overlayBox(frame, attached) : null;
  const overlayClipBox = overlayEligible && attached && overlayLayout ? overlayClip(frame, overlayLayout) : null;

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
      adjustTab === 'Size' &&
      adjustModel?.spacingSupported &&
      adjustModel.width &&
      adjustModel.height ? (
        <>
          <View
            testID="size-handle-width"
            accessibilityRole="adjustable"
            accessibilityLabel="Drag to change width"
            style={[
              styles.sizeHandle,
              {
                left: frame.left + frame.width - SIZE_HANDLE / 2,
                top: frame.top + frame.height / 2 - SIZE_HANDLE / 2,
              },
            ]}
            {...widthHandlePan.panHandlers}
          >
            <Text style={styles.sizeHandleText}>↔</Text>
          </View>
          <View
            testID="size-handle-height"
            accessibilityRole="adjustable"
            accessibilityLabel="Drag to change height"
            style={[
              styles.sizeHandle,
              {
                left: frame.left + frame.width / 2 - SIZE_HANDLE / 2,
                top: frame.top + frame.height - SIZE_HANDLE / 2,
              },
            ]}
            {...heightHandlePan.panHandlers}
          >
            <Text style={styles.sizeHandleText}>↕</Text>
          </View>
        </>
      ) : null}

      {!kept ? (
        <View
          style={[styles.bottomChrome, { bottom: bottomOffset(keyboardHeight) }]}
          pointerEvents="box-none"
        >
          {versionsActive ? (
            <Animated.View
              style={[styles.sheet, styles.sheetAnimated, { height: sheetHeightAnim }]}
              testID="swipe-sheet"
            >
              <View style={styles.sheetHandleRow} testID="sheet-handle" {...sheetPan.panHandlers}>
                <Pressable
                  testID="sheet-toggle"
                  accessibilityRole="button"
                  accessibilityLabel={sheetOpen ? 'Hide chat' : 'Open chat'}
                  style={styles.sheetHandleButton}
                  onPress={() => setSheetOpen((open) => !open)}
                >
                  <View style={styles.grabber} />
                  <Text style={styles.sheetHandleText}>Chat</Text>
                </Pressable>
                {sheetOpen ? (
                  <Pressable
                    testID="sheet-close"
                    accessibilityRole="button"
                    accessibilityLabel="Close chat"
                    style={styles.sheetCloseButton}
                    onPress={() => setSheetOpen(false)}
                  >
                    <Text style={styles.sheetCloseText}>Close</Text>
                  </Pressable>
                ) : null}
              </View>
              <ScrollView
                style={styles.sheetScroll}
                contentContainerStyle={styles.sheetContent}
                keyboardShouldPersistTaps="handled"
                scrollEnabled={!reorderDragging}
                onContentSizeChange={(_, height) => setSheetScrollHeight(height)}
              >
                {sheetScrollContent}
              </ScrollView>
              <View
                style={styles.sheetFooter}
                onLayout={(event) => setSheetFooterHeight(event.nativeEvent.layout.height)}
              >
                {sheetInputArea}
              </View>
            </Animated.View>
          ) : (
            <View
              style={[
                styles.sheet,
                { maxHeight: adjustMode ? adjustCap : sheetCap },
              ]}
              testID="swipe-sheet"
              onLayout={(event) => setSheetMeasuredHeight(Math.round(event.nativeEvent.layout.height))}
            >
              <ScrollView
                style={styles.sheetScroll}
                contentContainerStyle={styles.sheetContent}
                keyboardShouldPersistTaps="handled"
                scrollEnabled={!reorderDragging}
              >
                {sheetScrollContent}
              </ScrollView>
              <View style={styles.sheetFooter}>{sheetInputArea}</View>
            </View>
          )}

          {versionsActive ? (
            <View style={styles.strip} testID="swipe-strip" {...stripPan.panHandlers}>
              <View style={styles.stripNav}>
                <Pressable
                  testID="swipe-prev"
                  accessibilityRole="button"
                  accessibilityLabel="Previous version"
                  style={styles.stripArrowButton}
                  onPress={() => move(-1)}
                >
                  <Text style={styles.stripArrow}>‹</Text>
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
                  <Text style={styles.stripArrow}>›</Text>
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
                  <Text style={styles.moreText}>More like this</Text>
                </Pressable>
                <Pressable
                  testID="swipe-discard"
                  accessibilityRole="button"
                  accessibilityLabel="Discard"
                  style={[styles.actionButton, styles.discardButton]}
                  disabled={keeping}
                  onPress={discard}
                >
                  <Text style={styles.discardText}>Discard</Text>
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
                    <Text style={styles.keepText}>Keep</Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {kept && preview.kept && !diffOpen ? (
        <View style={[styles.keptCard, { bottom: bottomOffset(keyboardHeight) }]} testID="swipe-kept">
          <Text style={styles.keptTitle} numberOfLines={1} testID="kept-title">
            Kept {preview.kept.file}
          </Text>
          <View style={styles.keptActions}>
            <Pressable
              testID="view-diff"
              accessibilityRole="button"
              accessibilityLabel="View diff"
              style={styles.viewDiffButton}
              onPress={() => setDiffOpen(true)}
            >
              <Text style={styles.viewDiffText}>View diff</Text>
            </Pressable>
            <Pressable
              testID="swipe-done"
              accessibilityRole="button"
              accessibilityLabel="Done"
              style={styles.doneButton}
              onPress={onDismiss}
            >
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>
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
              <Text style={styles.doneText}>Close</Text>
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
    left: 10,
    right: 10,
    zIndex: 30,
    gap: 6,
  },
  sheet: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: 8,
  },
  sheetAnimated: {
    overflow: 'hidden',
  },
  sheetHandleRow: {
    height: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetHandleButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  sheetHandleText: {
    color: '#D1D5DB',
    fontSize: 11,
    fontWeight: '700',
  },
  sheetScroll: {
    flexShrink: 1,
  },
  sheetContent: {
    gap: 8,
    paddingBottom: 4,
  },
  sheetFooter: {
    gap: 8,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#6B7280',
  },
  sheetCloseButton: {
    position: 'absolute',
    right: 0,
    top: -4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  sheetCloseText: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '700',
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
  chat: {
    maxHeight: 84,
  },
  chatContent: {
    gap: 6,
    paddingVertical: 2,
  },
  bubble: {
    maxWidth: '92%',
    paddingHorizontal: 10,
    paddingVertical: 7,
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
    fontSize: 13,
  },
  assistantText: {
    color: '#E5E7EB',
    fontSize: 13,
  },
  bubbleImage: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  segmented: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 10,
    backgroundColor: '#1F2937',
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  segmentActive: {
    backgroundColor: '#FF5A1F',
  },
  segmentText: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '700',
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  typeBlock: {
    gap: 6,
  },
  suggestionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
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
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
    minWidth: 56,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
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
  speakRow: {
    gap: 6,
  },
  voiceButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#1F2937',
  },
  voiceActive: {
    backgroundColor: '#B91C1C',
  },
  voiceButtonText: {
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '700',
  },
  modeHint: {
    color: '#9CA3AF',
    fontSize: 12,
  },
  imageRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#1F2937',
  },
  modeButtonText: {
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '700',
  },
  designOverlay: {
    position: 'absolute',
    zIndex: 5,
  },
  attachedBlock: {
    gap: 4,
  },
  attachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overlayControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overlayToggle: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: '#1F2937',
  },
  overlayToggleText: {
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '700',
  },
  overlayPercent: {
    width: 36,
    color: '#D1D5DB',
    fontSize: 12,
    textAlign: 'right',
  },
  focusBlock: {
    gap: 6,
    paddingTop: 2,
  },
  focusQuestion: {
    color: '#D1D5DB',
    fontSize: 12,
  },
  focusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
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
  matchButton: {
    alignSelf: 'flex-start',
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#FF5A1F',
  },
  matchText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  attachedThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
  },
  attachedText: {
    flex: 1,
    color: '#D1D5DB',
    fontSize: 12,
  },
  attachedRemove: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachedRemoveText: {
    color: '#FCA5A5',
    fontSize: 18,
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
  adjustActions: {
    flexDirection: 'row',
    gap: 8,
  },
  adjustButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
    borderRadius: 12,
  },
  sizeHandle: {
    position: 'absolute',
    zIndex: 15,
    width: SIZE_HANDLE,
    height: SIZE_HANDLE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: SIZE_HANDLE / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: '#FF5A1F',
  },
  sizeHandleText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  strip: {
    height: STRIP_HEIGHT,
    padding: 8,
    borderRadius: 16,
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
  discardButton: {
    backgroundColor: '#374151',
  },
  keepButton: {
    backgroundColor: '#FF5A1F',
  },
  moreText: {
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  discardText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  keepText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  keptCard: {
    position: 'absolute',
    left: 10,
    right: 10,
    zIndex: 30,
    padding: 14,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: 10,
  },
  keptTitle: {
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '800',
  },
  keptActions: {
    flexDirection: 'row',
    gap: 10,
  },
  viewDiffButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  viewDiffText: {
    color: '#A7F3D0',
    fontSize: 14,
    fontWeight: '700',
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
