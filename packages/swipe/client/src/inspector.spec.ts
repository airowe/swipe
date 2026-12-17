import { describe, expect, it } from 'bun:test';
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
    const calls: Array<{ view: unknown; x: number; y: number }> = [];
    const hook: DevToolsHook = {
      renderers: new Map([
        [
          1,
          {
            rendererConfig: {
              getInspectorDataForViewAtPoint: (view, x, y, callback) => {
                calls.push({ view, x, y });
                callback(viewDataWithMeta(cardMeta));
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
    expect(result?.fiber).toBeDefined();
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
