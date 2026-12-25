import { describe, expect, it } from 'bun:test';
import type { FiberLike } from './fiberWalk';
import {
  inspectAtPoint,
  type DevToolsHook,
  type InspectorViewData,
  type Renderer,
} from './inspector';
import type { SwipeMeta } from './types';

const cardMeta: SwipeMeta = {
  id: 'src/components/Card.tsx#Card',
  file: '/project/src/components/Card.tsx',
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: '',
  imports: [],
};

function wrappedFiber(componentMeta: SwipeMeta) {
  const wrapper = () => null;
  Object.assign(wrapper, { __swipeMeta: componentMeta });
  return { type: wrapper, return: null };
}

function viewDataWithMeta(componentMeta: SwipeMeta | null): InspectorViewData {
  return {
    closestInstance: componentMeta ? wrappedFiber(componentMeta) : { type: undefined, return: null },
    frame: { left: 10, top: 20, width: 100, height: 50 },
    hierarchy: [{ name: 'View' }, { name: 'Card' }],
  };
}

function rendererReturning(data: InspectorViewData): Renderer {
  return {
    rendererConfig: {
      getInspectorDataForViewAtPoint: (_view, _x, _y, callback) => {
        callback(data);
      },
    },
  };
}

function hookWith(renderers: Renderer[]): DevToolsHookLike {
  return { renderers: new Map(renderers.map((renderer, index) => [index, renderer])) };
}

type DevToolsHookLike = DevToolsHook;

describe('inspectAtPoint', () => {
  it('asks the renderer for the view at the point and returns the nearest swipe component', async () => {
    const viewData = viewDataWithMeta(cardMeta);
    const calls: Array<{ view: unknown; x: number; y: number }> = [];
    const hook: DevToolsHook = {
      renderers: new Map([
        [
          1,
          {
            rendererConfig: {
              getInspectorDataForViewAtPoint: (view, x, y, callback) => {
                calls.push({ view, x, y });
                callback(viewData);
              },
            },
          },
        ],
      ]),
    };
    const view = { fakeView: true };
    const result = await inspectAtPoint(view, 42, 84, { hook });
    expect(calls).toEqual([{ view, x: 42, y: 84 }]);
    expect(result).toMatchObject({
      meta: cardMeta,
      frame: { left: 10, top: 20, width: 100, height: 50 },
      hierarchy: ['View', 'Card'],
    });
    expect(result?.fiber).toBe(viewData.closestInstance as FiberLike);
  });

  it('returns null when the tapped view has no swipe component', async () => {
    const hook = hookWith([rendererReturning(viewDataWithMeta(null))]);
    expect(await inspectAtPoint({}, 1, 1, { hook })).toBeNull();
  });

  it('returns null when there is no devtools hook or no inspector support', async () => {
    expect(await inspectAtPoint({}, 1, 1, { hook: null })).toBeNull();
    expect(await inspectAtPoint({}, 1, 1, { hook: hookWith([{}]) })).toBeNull();
  });

  it('skips renderers without an inspector and uses the next one', async () => {
    const hook = hookWith([{}, rendererReturning(viewDataWithMeta(cardMeta))]);
    const result = await inspectAtPoint({}, 1, 1, { hook });
    expect(result?.meta).toEqual(cardMeta);
  });

  it('resolves null when no renderer ever calls back', async () => {
    const silent: Renderer = {
      rendererConfig: { getInspectorDataForViewAtPoint: () => {} },
    };
    const result = await inspectAtPoint({}, 1, 1, { hook: hookWith([silent]), timeoutMs: 5 });
    expect(result).toBeNull();
  });
});

type MeasureCallback = (
  x: number,
  y: number,
  width: number,
  height: number,
  pageX: number,
  pageY: number,
) => void;

function hostWithMeasure(
  type: string,
  measure: ((callback: MeasureCallback) => void) | undefined,
): FiberLike {
  return { type, stateNode: measure ? { measure } : undefined, child: null, sibling: null };
}

function linked(parent: FiberLike, children: FiberLike[]): FiberLike {
  let previous: FiberLike | null = null;
  for (const child of children) {
    child.return = parent;
    if (previous) previous.sibling = child;
    else parent.child = child;
    previous = child;
  }
  return parent;
}

function cardTree(measure: ((callback: MeasureCallback) => void) | undefined): {
  tappedText: FiberLike;
  rootHost: FiberLike;
} {
  const wrapper = wrappedFiber(cardMeta) as FiberLike;
  const rootHost = hostWithMeasure('View', measure);
  const pressed = linked({ type: () => null, return: null, child: null, sibling: null }, [rootHost]);
  const tappedText = hostWithMeasure('Text', undefined);
  linked(rootHost, [tappedText]);
  const swipeHost = linked({ type: () => null, return: null, child: null, sibling: null }, [pressed]);
  linked(wrapper, [swipeHost]);
  return { tappedText, rootHost };
}

function viewDataFor(closestInstance: FiberLike): InspectorViewData {
  return {
    closestInstance,
    frame: { left: 40, top: 441, width: 170, height: 20 },
    hierarchy: [{ name: 'Text' }, { name: 'View' }, { name: 'Card' }],
  };
}

describe('inspectAtPoint root frame', () => {
  it('outlines the selected component root view instead of the tapped child', async () => {
    const { tappedText, rootHost } = cardTree((callback) => {
      callback(0, 0, 380, 144, 11, 417);
    });
    const hook = hookWith([rendererReturning(viewDataFor(tappedText))]);
    const result = await inspectAtPoint({}, 105, 441, { hook });
    expect(result?.meta).toEqual(cardMeta);
    expect(result?.frame).toEqual({ left: 11, top: 417, width: 380, height: 144 });
    expect(result?.fiber).toBe(tappedText);
    expect(rootHost.type).toBe('View');
  });

  it('falls back to the tapped frame when the root view cannot be measured', async () => {
    const { tappedText } = cardTree(undefined);
    const hook = hookWith([rendererReturning(viewDataFor(tappedText))]);
    const result = await inspectAtPoint({}, 105, 441, { hook });
    expect(result?.frame).toEqual({ left: 40, top: 441, width: 170, height: 20 });
  });

  it('falls back to the tapped frame when measurement reports a zero size', async () => {
    const { tappedText } = cardTree((callback) => {
      callback(0, 0, 0, 0, 0, 0);
    });
    const hook = hookWith([rendererReturning(viewDataFor(tappedText))]);
    const result = await inspectAtPoint({}, 105, 441, { hook });
    expect(result?.frame).toEqual({ left: 40, top: 441, width: 170, height: 20 });
  });

  it('falls back to the tapped frame when measurement never calls back', async () => {
    const { tappedText } = cardTree(() => {});
    const hook = hookWith([rendererReturning(viewDataFor(tappedText))]);
    const result = await inspectAtPoint({}, 105, 441, { hook });
    expect(result?.frame).toEqual({ left: 40, top: 441, width: 170, height: 20 });
  });
});
