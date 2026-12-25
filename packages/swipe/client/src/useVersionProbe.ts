import { useCallback, useEffect, useRef, useState } from 'react';
import { silenceRenderErrorDialog } from './errorDialog';
import { buildRequireMap, evaluateComponent } from './evaluate';
import { evaluateInsertVersion } from './insertClient';
import type { VersionPayload } from './redesignClient';
import { getLastProps } from './registry';
import { baseModules } from './runtimeModules';
import type { SwipeImpl, SwipeMeta } from './types';

type ProbeState = {
  key: number;
  impl: SwipeImpl;
  props: Record<string, unknown>;
  finish: (ok: boolean) => void;
};

export type VersionProber = {
  probe: ProbeState | null;
  prepareVersion: (meta: SwipeMeta, version: VersionPayload) => Promise<SwipeImpl | null>;
};

const RESTORE_DELAY_MS = 500;
const PROBE_LIMIT_MS = 5000;

export function useVersionProbe(limitMs: number = PROBE_LIMIT_MS): VersionProber {
  const [probe, setProbe] = useState<ProbeState | null>(null);
  const probeKeyRef = useRef(0);
  const lastProbeRef = useRef<Promise<unknown>>(Promise.resolve());
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silencedConsoleRef = useRef<typeof console.error | null>(null);
  const restoreDialogRef = useRef<(() => void) | null>(null);

  const restoreRenderErrors = useCallback(() => {
    if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = null;
    if (silencedConsoleRef.current) {
      console.error = silencedConsoleRef.current;
      silencedConsoleRef.current = null;
    }
    restoreDialogRef.current?.();
    restoreDialogRef.current = null;
  }, []);

  const silenceRenderErrors = useCallback(() => {
    if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = null;
    if (!silencedConsoleRef.current) {
      silencedConsoleRef.current = console.error;
      console.error = () => {};
    }
    if (!restoreDialogRef.current) {
      restoreDialogRef.current = silenceRenderErrorDialog();
    }
  }, []);

  useEffect(() => restoreRenderErrors, [restoreRenderErrors]);

  const renderOffscreen = useCallback(
    (impl: SwipeImpl, props: Record<string, unknown>): Promise<boolean> =>
      new Promise((resolve) => {
        probeKeyRef.current += 1;
        silenceRenderErrors();
        let finished = false;
        const finish = (ok: boolean) => {
          if (finished) return;
          finished = true;
          clearTimeout(limit);
          setProbe(null);
          restoreTimerRef.current = setTimeout(restoreRenderErrors, RESTORE_DELAY_MS);
          resolve(ok);
        };
        const limit = setTimeout(() => finish(false), limitMs);
        setProbe({ key: probeKeyRef.current, impl, props, finish });
      }),
    [limitMs, restoreRenderErrors, silenceRenderErrors],
  );

  const prepareVersion = useCallback(
    async (meta: SwipeMeta, version: VersionPayload): Promise<SwipeImpl | null> => {
      let impl: SwipeImpl;
      try {
        if (version.added) {
          impl = evaluateInsertVersion(meta, version, baseModules);
        } else {
          const base = baseModules();
          if (version.tokenModule) {
            base[version.tokenModule.source] = version.tokenModule.module;
          }
          const baseRequire = buildRequireMap(meta.imports, base, meta.requires);
          const requireFn = version.assetRequire
            ? (source: string) =>
                source === version.assetRequire
                  ? ({ uri: version.assetUri ?? '' } as unknown as Record<string, unknown>)
                  : baseRequire(source)
            : baseRequire;
          impl = evaluateComponent(version.code, meta.name, requireFn);
        }
      } catch (error) {
        console.warn('[swipe] version failed to evaluate:', (error as Error).message);
        return null;
      }
      const turn = lastProbeRef.current.then(() =>
        renderOffscreen(impl, getLastProps(meta.id) ?? {}),
      );
      lastProbeRef.current = turn;
      const passed = await turn;
      if (!passed) {
        console.warn('[swipe] version dropped: render threw or did not finish');
        return null;
      }
      return impl;
    },
    [renderOffscreen],
  );

  return { probe, prepareVersion };
}
