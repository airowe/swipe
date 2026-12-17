import { findNearestSwipeMeta, type FiberLike } from './fiberWalk';
import type { SwipeMeta } from './types';

export type InspectorFrame = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type InspectorViewData = {
  closestInstance?: unknown;
  frame: InspectorFrame;
  hierarchy: ReadonlyArray<{ name: string | null }>;
  touchedViewTag?: number;
};

export type Renderer = {
  rendererConfig?: {
    getInspectorDataForViewAtPoint?: (
      inspectedView: unknown,
      x: number,
      y: number,
      callback: (viewData: InspectorViewData) => boolean | void,
    ) => void;
  };
};

export type DevToolsHook = {
  renderers?: { values(): Iterable<Renderer> };
};

export type InspectResult = {
  meta: SwipeMeta;
  frame: InspectorFrame;
  hierarchy: string[];
  fiber?: FiberLike;
};

export type InspectOptions = {
  hook?: DevToolsHook | null;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 1500;

type GlobalWithDevTools = typeof globalThis & {
  __REACT_DEVTOOLS_GLOBAL_HOOK__?: DevToolsHook;
};

export function getDevToolsHook(): DevToolsHook | null {
  const globalObject = globalThis as GlobalWithDevTools;
  return globalObject.__REACT_DEVTOOLS_GLOBAL_HOOK__ ?? null;
}

export function findSwipeMetaInViewData(viewData: InspectorViewData): SwipeMeta | null {
  return findNearestSwipeMeta(viewData.closestInstance as FiberLike | null | undefined);
}

export function inspectAtPoint(
  inspectedView: unknown,
  x: number,
  y: number,
  options: InspectOptions = {},
): Promise<InspectResult | null> {
  const hook = options.hook === undefined ? getDevToolsHook() : options.hook;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    const inspectors: NonNullable<
      NonNullable<Renderer['rendererConfig']>['getInspectorDataForViewAtPoint']
    >[] = [];
    if (hook?.renderers) {
      for (const renderer of hook.renderers.values()) {
        const inspect = renderer?.rendererConfig?.getInspectorDataForViewAtPoint;
        if (typeof inspect === 'function') inspectors.push(inspect);
      }
    }
    if (inspectors.length === 0) {
      resolve(null);
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: InspectResult | null) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(result);
    };

    timer = setTimeout(() => finish(null), timeoutMs);

    for (const inspect of inspectors) {
      inspect(inspectedView, x, y, (viewData) => {
        if (settled || !viewData || viewData.hierarchy.length === 0) return false;
        const meta = findSwipeMetaInViewData(viewData);
        if (!meta) {
          finish(null);
          return true;
        }
        finish({
          meta,
          frame: viewData.frame,
          hierarchy: viewData.hierarchy
            .map((item) => item.name)
            .filter((name): name is string => typeof name === 'string'),
          fiber: viewData.closestInstance as FiberLike | undefined,
        });
        return true;
      });
    }
  });
}
