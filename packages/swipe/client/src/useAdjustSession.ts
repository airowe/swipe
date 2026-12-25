import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  buildAdjustChanges,
  initialAdjustValues,
  type AdjustChange,
  type AdjustModel,
  type AdjustValues,
} from '../../shared/adjust';
import { fetchAdjustModel, keepAdjust, previewAdjust } from './adjustClient';
import { errorMessage } from './panelText';
import type { PreviewAction, PreviewState } from './previewState';
import { fetchSwipeToken, type VersionPayload } from './redesignClient';
import { resetComponent, swapComponent } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';

const PREVIEW_THROTTLE_MS = 70;

type AdjustSessionInput = {
  meta: SwipeMeta;
  serverUrl: string;
  metroOrigin: string | null;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
  onAdjustShown?: () => void;
  commit: (action: PreviewAction) => PreviewState;
};

export type AdjustSession = {
  model: AdjustModel | null;
  loading: boolean;
  error: string | null;
  values: AdjustValues;
  notice: string | null;
  keeping: boolean;
  modeRef: RefObject<boolean>;
  modelRef: RefObject<AdjustModel | null>;
  valuesRef: RefObject<AdjustValues>;
  applyValues: (next: AdjustValues) => void;
  clearPreview: () => void;
  clearValues: () => void;
  reset: () => void;
  loadModel: () => void;
  keep: () => Promise<void>;
};

// The Style tool's session: the component's adjustable model, the values the
// controls hold, a throttled live preview of them, and keeping them to the file.
export function useAdjustSession({
  meta,
  serverUrl,
  metroOrigin,
  prepareVersion,
  onAdjustShown,
  commit,
}: AdjustSessionInput): AdjustSession {
  const [model, setModel] = useState<AdjustModel | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<AdjustValues>(initialAdjustValues);
  const [notice, setNotice] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);

  const modeRef = useRef(true);
  const loadingFromRef = useRef<string | null>(null);
  const modelRef = useRef<AdjustModel | null>(null);
  modelRef.current = model;
  const valuesRef = useRef<AdjustValues>(values);
  valuesRef.current = values;
  const sourceRef = useRef<string | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingChangesRef = useRef<AdjustChange[]>([]);
  const previewSeqRef = useRef(0);
  const previewInFlightRef = useRef(false);
  const onAdjustShownRef = useRef(onAdjustShown);
  onAdjustShownRef.current = onAdjustShown;

  const refreshAdjustFrame = useCallback(() => {
    onAdjustShownRef.current?.();
    setTimeout(() => onAdjustShownRef.current?.(), 250);
    setTimeout(() => onAdjustShownRef.current?.(), 600);
  }, []);

  const runAdjustPreview = useCallback(
    async (changes: AdjustChange[], seq: number) => {
      if (changes.length === 0) {
        resetComponent(meta.id);
        sourceRef.current = null;
        setNotice(null);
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
        if (seq !== previewSeqRef.current || !modeRef.current) return;
        sourceRef.current = result.baseSource;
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
          if (seq !== previewSeqRef.current || !modeRef.current) return;
          if (impl) {
            swapComponent(meta.id, impl, meta.signature);
            refreshAdjustFrame();
          }
          setNotice(
            result.unsupported.length > 0
              ? 'Previewed the literal values. Keep will ask the model for the rest.'
              : null,
          );
        } else {
          const reason = result.unsupported[0]?.reason ?? 'the change cannot be previewed';
          setNotice(`Live preview isn't available: ${reason} Keep will ask the model for the exact values.`);
        }
      } catch (caught) {
        if (seq !== previewSeqRef.current || !modeRef.current) return;
        setNotice(errorMessage(caught, serverUrl));
      }
    },
    [meta, metroOrigin, prepareVersion, refreshAdjustFrame, serverUrl],
  );

  // At most one preview request in flight; the latest values follow when it settles.
  const schedulePreviewRef = useRef<(changes: AdjustChange[]) => void>(() => {});
  const schedulePreview = useCallback(
    (changes: AdjustChange[]) => {
      pendingChangesRef.current = changes;
      if (previewTimerRef.current || previewInFlightRef.current) return;
      previewTimerRef.current = setTimeout(() => {
        previewTimerRef.current = null;
        const next = pendingChangesRef.current;
        const seq = ++previewSeqRef.current;
        previewInFlightRef.current = true;
        void runAdjustPreview(next, seq).finally(() => {
          if (seq !== previewSeqRef.current) return;
          previewInFlightRef.current = false;
          if (JSON.stringify(pendingChangesRef.current) !== JSON.stringify(next)) {
            schedulePreviewRef.current(pendingChangesRef.current);
          }
        });
      }, PREVIEW_THROTTLE_MS);
    },
    [runAdjustPreview],
  );
  schedulePreviewRef.current = schedulePreview;

  const cancelPreview = useCallback(() => {
    previewSeqRef.current += 1;
    previewInFlightRef.current = false;
    pendingChangesRef.current = [];
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  }, []);

  useEffect(() => cancelPreview, [cancelPreview]);

  const applyValues = useCallback((next: AdjustValues) => {
    valuesRef.current = next;
    setValues(next);
    const current = modelRef.current;
    if (current) schedulePreviewRef.current(buildAdjustChanges(current, next));
  }, []);

  const clearPreview = useCallback(() => {
    cancelPreview();
    resetComponent(meta.id);
    refreshAdjustFrame();
  }, [cancelPreview, meta.id, refreshAdjustFrame]);

  const clearValues = useCallback(() => {
    valuesRef.current = initialAdjustValues();
    setValues(initialAdjustValues());
    setNotice(null);
    setError(null);
    sourceRef.current = null;
  }, []);

  const reset = useCallback(() => {
    clearPreview();
    clearValues();
  }, [clearPreview, clearValues]);

  const loadModel = useCallback(() => {
    if (modelRef.current || loadingFromRef.current === serverUrl) return;
    loadingFromRef.current = serverUrl;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const token = await fetchSwipeToken(metroOrigin);
        const loaded = await fetchAdjustModel(
          serverUrl,
          { relativeFile: meta.relativeFile, name: meta.name },
          fetch,
          token ?? undefined,
        );
        if (loadingFromRef.current === serverUrl) setModel(loaded);
      } catch (caught) {
        if (loadingFromRef.current === serverUrl && modeRef.current) setError(errorMessage(caught, serverUrl));
      } finally {
        if (loadingFromRef.current === serverUrl) {
          loadingFromRef.current = null;
          setLoading(false);
        }
      }
    })();
  }, [meta.name, meta.relativeFile, metroOrigin, serverUrl]);

  useEffect(() => {
    loadModel();
  }, [loadModel]);

  const keep = useCallback(async () => {
    const current = modelRef.current;
    if (!current || keeping) return;
    const changes = buildAdjustChanges(current, valuesRef.current);
    if (changes.length === 0) return;
    cancelPreview();
    setKeeping(true);
    setError(null);
    try {
      const token = await fetchSwipeToken(metroOrigin);
      const baseSource = sourceRef.current;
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
    } catch (caught) {
      setError(errorMessage(caught, serverUrl));
    } finally {
      setKeeping(false);
    }
  }, [cancelPreview, keeping, commit, meta, metroOrigin, serverUrl]);

  return {
    model,
    loading,
    error,
    values,
    notice,
    keeping,
    modeRef,
    modelRef,
    valuesRef,
    applyValues,
    clearPreview,
    clearValues,
    reset,
    loadModel,
    keep,
  };
}
