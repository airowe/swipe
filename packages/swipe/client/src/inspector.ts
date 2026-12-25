import { findNearestSwipeMeta, findSwipeFiber, findSwipeRootHost, type FiberLike } from './fiberWalk';
import type { SwipeMeta } from './types';
import { usagePlaceOf } from './usage';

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
  // Where the tapped instance is written, when the app's code says so.
  usage?: string;
};

export type InspectOptions = {
  hook?: DevToolsHook | null;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 1500;
const MEASURE_FALLBACK_MS = 120;

type MeasurableNode = {
  measure?: (
    callback: (
      x: number,
      y: number,
      width: number,
      height: number,
      pageX: number,
      pageY: number,
    ) => void,
  ) => void;
  measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

function resolveMeasurable(stateNode: unknown): MeasurableNode | null {
  let current: unknown = stateNode;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current !== 'object' && typeof current !== 'function') return null;
    const node = current as MeasurableNode & {
      canonical?: { publicInstance?: unknown };
      node?: unknown;
    };
    if (typeof node.measure === 'function' || typeof node.measureInWindow === 'function') {
      return node;
    }
    if (node.canonical?.publicInstance) {
      current = node.canonical.publicInstance;
      continue;
    }
    if (node.node) {
      current = node.node;
      continue;
    }
    return null;
  }
  return null;
}

export function measureRootFrame(fiber: FiberLike | null | undefined): Promise<InspectorFrame | null> {
  const host = findSwipeRootHost(fiber);
  const node = resolveMeasurable(host?.stateNode);
  if (!node) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (frame: InspectorFrame | null) => {
      if (settled) return;
      settled = true;
      resolve(frame);
    };
    const accept = (left: number, top: number, width: number, height: number) => {
      if (!(width > 0) || !(height > 0)) {
        finish(null);
        return;
      }
      finish({ left, top, width, height });
    };
    try {
      if (typeof node.measure === 'function') {
        node.measure((_x, _y, width, height, pageX, pageY) => accept(pageX, pageY, width, height));
      } else if (typeof node.measureInWindow === 'function') {
        node.measureInWindow((x, y, width, height) => accept(x, y, width, height));
      } else {
        finish(null);
      }
    } catch {
      finish(null);
    }
  });
}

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

    let pending = false;
    for (const inspect of inspectors) {
      inspect(inspectedView, x, y, (viewData) => {
        if (settled || pending || !viewData || viewData.hierarchy.length === 0) return false;
        const meta = findSwipeMetaInViewData(viewData);
        if (!meta) {
          finish(null);
          return true;
        }
        pending = true;
        const instance = viewData.closestInstance as FiberLike | undefined;
        const hierarchy = viewData.hierarchy
          .map((item) => item.name)
          .filter((name): name is string => typeof name === 'string');
        const usage = usagePlaceOf(findSwipeFiber(instance));
        const found = { meta, hierarchy, fiber: instance, ...(usage ? { usage } : {}) };
        const fallbackFrame = viewData.frame;
        const fallbackTimer = setTimeout(() => {
          finish({ ...found, frame: fallbackFrame });
        }, MEASURE_FALLBACK_MS);
        void measureRootFrame(instance).then((measured) => {
          clearTimeout(fallbackTimer);
          finish({ ...found, frame: measured ?? fallbackFrame });
        });
        return true;
      });
    }
  });
}
