import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { overlayBox, overlayClip, overlayShowing, type OverlayFrame } from './designOverlay';
import { fetchLinkScreenshot, linkHost, parseLinkMessage } from './linkClient';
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
  fetchSwipeToken,
  keepVersion,
  streamRedesign,
  type PoolStatus,
  type VersionPayload,
} from './redesignClient';
import type { ReferenceImage } from './referenceImage';
import { resetComponent, swapComponent } from './registry';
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
  onPanelHeightChange?: (height: number) => void;
  onOverlayVisibleChange?: (visible: boolean) => void;
  onVersionShown: () => void;
  pickImage?: (source: 'library' | 'camera') => Promise<ReferenceImage | null>;
  voice?: VoiceRecorder;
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
  onPanelHeightChange,
  onOverlayVisibleChange,
  onVersionShown,
  pickImage,
  voice,
}: RedesignPanelProps) {
  const [complaint, setComplaint] = useState('');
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

  const stateRef = useRef<PreviewState>(preview);
  stateRef.current = preview;
  const poolRef = useRef<PoolStatus | null>(pool);
  poolRef.current = pool;
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const attachedRef = useRef<ReferenceImage | null>(attached);
  attachedRef.current = attached;
  const messageIdRef = useRef(0);
  const lastRequestRef = useRef<string | null>(null);
  const chatRef = useRef<ScrollViewInstance>(null);

  const addMessage = useCallback((role: ChatMessage['role'], text: string, imageUri?: string) => {
    messageIdRef.current += 1;
    const message: ChatMessage = { id: messageIdRef.current, role, text, imageUri };
    messagesRef.current = [...messagesRef.current, message];
    setMessages(messagesRef.current);
  }, []);

  const showingOverlay = overlayShowing(attached !== null, overlayVisible, preview.status);
  const onOverlayVisibleChangeRef = useRef(onOverlayVisibleChange);
  onOverlayVisibleChangeRef.current = onOverlayVisibleChange;
  useEffect(() => {
    onOverlayVisibleChangeRef.current?.(showingOverlay);
  }, [showingOverlay]);
  useEffect(() => () => onOverlayVisibleChangeRef.current?.(false), []);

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

    lastRequestRef.current = text;
    addMessage('user', text, imageUri);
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
        complaint: text,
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
          const chosen = currentVersion(next);
          const chosenImpl = chosen ? implsRef.current.get(chosen.index) : undefined;
          if (chosen && chosenImpl) {
            swapComponent(meta.id, chosenImpl, chosen.signature);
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
  ) => {
    const text = (textOverride ?? complaint).trim();
    if (
      !text ||
      linking ||
      (poolRef.current !== null && !poolRef.current.ready) ||
      stateRef.current.status === 'streaming' ||
      stateRef.current.status === 'keeping' ||
      stateRef.current.status === 'kept'
    ) {
      return;
    }
    setStatusNotice(null);
    const link = imageOverride === undefined ? parseLinkMessage(text) : null;
    if (!link) {
      const image = imageOverride !== undefined ? imageOverride : attachedRef.current;
      await runJob(text, image, fresh, textOverride === undefined);
      return;
    }
    setLinking(true);
    setStatusNotice({ kind: 'link', text: 'Screenshotting link…' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const image = await fetchLinkScreenshot(serverUrl, link.url, token ?? undefined);
      setAttached(image);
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
        return;
      }
      setStatusNotice({ kind: 'link', text: `Screenshot of ${host} attached` });
      await runJob(link.rest, image, fresh, textOverride === undefined);
    } catch (error) {
      setStatusNotice({ kind: 'link', text: errorMessage(error, serverUrl) });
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

  const matchThis = useCallback(() => {
    const image = attachedRef.current;
    if (!image) return;
    void send('Match this reference image', image, true);
  }, [send]);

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
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await transcribeVoice(serverUrl, clip, token ?? undefined);
      const transcript = cleanTranscript(result.text);
      if (transcript) setComplaint(transcript);
      setStatusNotice({ kind: 'voice', text: transcriptionNotice(result) });
      console.log(
        `[swipe] transcribed in ${result.durationMs}ms model=${result.model} bytes=${clip.bytes.length}`,
      );
    } catch (error) {
      setStatusNotice({ kind: 'voice', text: errorMessage(error, serverUrl) });
    } finally {
      setTranscribing(false);
    }
  }, [voice, transcribing, recording, serverUrl, metroOrigin]);

  const moreLikeThis = useCallback(() => {
    const chosen = currentVersion(stateRef.current);
    const last = repeatRequest(lastRequestRef.current);
    if (chosen && last) void send(last);
  }, [send]);

  const move = useCallback(
    (delta: number) => {
      const next = commit({ type: 'move', delta });
      const chosen = currentVersion(next);
      const impl = chosen ? implsRef.current.get(chosen.index) : undefined;
      if (chosen && impl) {
        swapComponent(meta.id, impl, chosen.signature);
        onVersionShownRef.current();
      }
    },
    [commit, meta.id],
  );

  const keep = useCallback(async () => {
    const state = stateRef.current;
    const chosen = currentVersion(state);
    if (!state.jobId || !chosen) return;
    commit({ type: 'keepStart' });
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const result = await keepVersion(serverUrl, state.jobId, chosen.index, fetch, token ?? undefined);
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

  const canSwipe =
    preview.versions.length > 1 &&
    (preview.status === 'streaming' || preview.status === 'ready' || preview.status === 'error');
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
  const sendDisabled =
    busy ||
    keeping ||
    kept ||
    warming ||
    linking ||
    recording ||
    transcribing ||
    !complaint.trim();
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');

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
          onPress={() => setAttached(null)}
        >
          <Text style={styles.attachedRemoveText}>×</Text>
        </Pressable>
      </View>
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
    </View>
  ) : null;

  const inputRow = (
    <View style={styles.inputRow}>
      {voice ? (
        <Pressable
          testID="voice-button"
          accessibilityRole="button"
          accessibilityLabel={recording ? 'Stop recording' : 'Record voice'}
          style={[
            styles.attachButton,
            recording && styles.voiceActive,
            transcribing && styles.sendDisabled,
          ]}
          disabled={transcribing}
          onPress={() => void toggleVoice()}
        >
          <Text style={styles.attachText}>
            {recording ? 'Stop' : transcribing ? '…' : 'Mic'}
          </Text>
        </Pressable>
      ) : null}
      {pickImage ? (
        <>
          <Pressable
            testID="attach-photo"
            accessibilityRole="button"
            accessibilityLabel="Attach photo"
            style={[styles.attachButton, attaching && styles.sendDisabled]}
            disabled={attaching}
            onPress={() => void attach('library')}
          >
            <Text style={styles.attachText}>Photo</Text>
          </Pressable>
          <Pressable
            testID="attach-camera"
            accessibilityRole="button"
            accessibilityLabel="Take photo"
            style={[styles.attachButton, attaching && styles.sendDisabled]}
            disabled={attaching}
            onPress={() => void attach('camera')}
          >
            <Text style={styles.attachText}>Camera</Text>
          </Pressable>
        </>
      ) : null}
      <TextInput
        testID="redesign-input"
        style={styles.input}
        value={complaint}
        onChangeText={setComplaint}
        placeholder="Describe the change…"
        placeholderTextColor="#9CA3AF"
        editable={
          !busy && !keeping && !kept && !warming && !linking && !recording && !transcribing
        }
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

  const inputArea = (
    <View>
      {inputRow}
      {statusNotice ? (
        <Text testID={`${statusNotice.kind}-status`} style={styles.status}>
          {statusNotice.text}
        </Text>
      ) : null}
    </View>
  );

  const overlayLayout = attached ? overlayBox(frame, attached) : null;
  const overlayClipBox = attached && overlayLayout ? overlayClip(frame, overlayLayout) : null;

  return (
    <>
      {attached && overlayVisible && overlayLayout && overlayClipBox && !kept ? (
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
      {!versionsActive ? (
        <View
          style={styles.panel}
          testID="redesign-panel"
          onLayout={(event) => onPanelHeightChange?.(event.nativeEvent.layout.height)}
        >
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
          {messages.length > 0 ? (
            <ScrollView
              ref={chatRef}
              style={styles.chat}
              contentContainerStyle={styles.chatContent}
              testID="chat-log"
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
          <View style={styles.topInputArea}>{inputArea}</View>
          {statusLines}
        </View>
      ) : null}

      {versionsActive ? (
        <View style={[styles.bottomStack, { bottom: bottomOffset(keyboardHeight) }]}>
          <View style={styles.chatStrip} testID="chat-strip">
            {lastAssistant ? (
              <Text style={styles.chatStripText} numberOfLines={1} testID="chat-latest">
                {lastAssistant.text}
              </Text>
            ) : null}
            {attachedPreview}
            {inputArea}
          </View>

          <View
            style={styles.bar}
            testID="swipe-bar"
            onLayout={(event) => onBarHeightChange(event.nativeEvent.layout.height)}
          >
            <View style={styles.barHeader}>
              <Text testID="swipe-counter" style={styles.counterText}>
                {counterText(preview)}
              </Text>
              {firstReadyText(firstReadyMs) ? (
                <Text testID="swipe-first-ready" style={styles.firstReady}>
                  {firstReadyText(firstReadyMs)}
                </Text>
              ) : null}
              <Text testID="swipe-direction" style={styles.directionText} numberOfLines={1}>
                {chosen.direction}
              </Text>
            </View>

            <View style={styles.track} testID="swipe-track" {...panResponder.panHandlers}>
              <Pressable testID="swipe-prev" accessibilityRole="button" accessibilityLabel="Previous version" onPress={() => move(-1)} hitSlop={10}>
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
              <Pressable testID="swipe-next" accessibilityRole="button" accessibilityLabel="Next version" onPress={() => move(1)} hitSlop={10}>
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
        </View>
      ) : null}

      {kept && preview.kept ? (
        <View style={styles.diffSheet} testID="swipe-diff">
          <View style={styles.diffHeader}>
            <Text style={styles.diffTitle} numberOfLines={1}>
              Kept {preview.kept.file}
            </Text>
            <Pressable testID="swipe-done" accessibilityRole="button" accessibilityLabel="Done" style={styles.doneButton} onPress={onDismiss}>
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
    bottom: 24,
    zIndex: 30,
    gap: 6,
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
  chatStrip: {
    padding: 8,
    borderRadius: 12,
    backgroundColor: PANEL,
    gap: 6,
  },
  chatStripText: {
    color: '#D1D5DB',
    fontSize: 12,
    fontWeight: '600',
  },
  topInputArea: {
    marginTop: 32,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  attachButton: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: '#1F2937',
  },
  voiceActive: {
    backgroundColor: '#B91C1C',
  },
  attachText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '700',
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
  matchButton: {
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
    padding: 12,
    borderRadius: 16,
    backgroundColor: PANEL,
    gap: 8,
  },
  barHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  counterText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  firstReady: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '600',
  },
  directionText: {
    flexShrink: 1,
    marginLeft: 'auto',
    color: '#FDE68A',
    fontSize: 14,
    fontWeight: '700',
  },
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  arrow: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: '700',
    paddingHorizontal: 6,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#6B7280',
  },
  dotActive: {
    width: 20,
    backgroundColor: '#FF5A1F',
  },
  hint: {
    color: '#D1D5DB',
    fontSize: 13,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: 14,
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
    fontSize: 14,
    fontWeight: '700',
  },
  discardText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  keepText: {
    color: '#FFFFFF',
    fontSize: 15,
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
