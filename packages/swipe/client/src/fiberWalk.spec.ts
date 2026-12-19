import { describe, expect, it } from 'bun:test';
import { countSwipeInstances, findNearestSwipeMeta, findSwipeRootHost, type FiberLike } from './fiberWalk';
import type { SwipeMeta } from './types';

function meta(name: string): SwipeMeta {
  return {
    id: `src/${name}.tsx#${name}`,
    file: `/project/src/${name}.tsx`,
    relativeFile: `src/${name}.tsx`,
    name,
    signature: '',
    imports: [],
  };
}

function wrappedFiber(componentMeta: SwipeMeta): { type: unknown } {
  const wrapper = () => null;
  Object.assign(wrapper, { __swipeMeta: componentMeta });
  return { type: wrapper };
}

function fiber(
  type: unknown,
  parent?: FiberLike | null,
  children: FiberLike[] = [],
): FiberLike {
  const node: FiberLike = { type, return: parent ?? null, child: null, sibling: null };
  let previous: FiberLike | null = null;
  for (const child of children) {
    child.return = node;
    if (previous) previous.sibling = child;
    else node.child = child;
    previous = child;
  }
  return node;
}

describe('findNearestSwipeMeta', () => {
  it('returns the meta of the nearest wrapped component up the fiber chain', () => {
    const badge = meta('Badge');
    const card = meta('Card');
    const cardWrapper = wrappedFiber(card);
    const badgeWrapper = wrappedFiber(badge);
    const badgeHost = fiber(undefined, cardWrapper as FiberLike);
    const inner = fiber(undefined, fiber(badgeWrapper.type, badgeHost));
    const start = fiber(undefined, inner);
    expect(findNearestSwipeMeta(start)).toEqual(badge);
  });

  it('skips fibers without swipe metadata and finds the enclosing component', () => {
    const card = meta('Card');
    const wrapper = wrappedFiber(card);
    const root = fiber(undefined, null);
    const host = fiber(undefined, fiber(wrapper.type, root));
    const start = fiber(undefined, host);
    expect(findNearestSwipeMeta(start)).toEqual(card);
  });

  it('reads metadata from elementType as well as type', () => {
    const card = meta('Card');
    const wrapper = wrappedFiber(card);
    const start: FiberLike = { type: undefined, elementType: wrapper.type, return: null };
    expect(findNearestSwipeMeta(start)).toEqual(card);
  });

  it('returns null when no swipe component is in the chain', () => {
    const root = fiber(undefined, null);
    const start = fiber(undefined, fiber(undefined, root));
    expect(findNearestSwipeMeta(start)).toBeNull();
  });

  it('returns null for a missing fiber and survives a cyclic chain', () => {
    expect(findNearestSwipeMeta(null)).toBeNull();
    const a: FiberLike = { type: undefined, return: null };
    const b: FiberLike = { type: undefined, return: a };
    a.return = b;
    expect(findNearestSwipeMeta(a)).toBeNull();
  });
});

describe('findSwipeRootHost', () => {
  it('returns the root host view of the wrapped component, not the tapped child', () => {
    const card = meta('Card');
    const wrapper = wrappedFiber(card);
    const tappedText = fiber('Text');
    const rootHost = fiber('View', null, [tappedText]);
    const pressable = fiber(() => null, null, [rootHost]);
    const swipeHost = fiber(() => null, null, [pressable]);
    const wrapperFiber = fiber(wrapper.type, null, [swipeHost]);
    expect(findSwipeRootHost(tappedText)).toBe(rootHost);
    expect(findSwipeRootHost(tappedText)?.type).toBe('View');
    expect(findSwipeRootHost(wrapperFiber)).toBe(rootHost);
  });

  it('returns null when no swipe component encloses the fiber', () => {
    const start = fiber('Text', fiber('View'));
    expect(findSwipeRootHost(start)).toBeNull();
    expect(findSwipeRootHost(null)).toBeNull();
  });

  it('returns null when the wrapped component has no host view in its subtree', () => {
    const card = meta('Card');
    const wrapper = wrappedFiber(card);
    const wrapperFiber = fiber(wrapper.type, null, [fiber(() => null)]);
    expect(findSwipeRootHost(wrapperFiber)).toBeNull();
  });
});

describe('countSwipeInstances', () => {
  it('counts every rendered instance of the selected component from the fiber root', () => {
    const card = meta('ProductCard');
    const other = meta('TagRow');
    const wrapper = wrappedFiber(card);
    const otherWrapper = wrappedFiber(other);
    const instance1 = fiber(wrapper.type, null, [fiber('View')]);
    const instance2 = fiber(wrapper.type, null, [fiber('View')]);
    const instance3 = fiber(wrapper.type, null, [fiber('View')]);
    const otherInstance = fiber(otherWrapper.type, null, [fiber('View')]);
    const list = fiber('View', null, [instance1, instance2, instance3, otherInstance]);
    const root = fiber('View', null, [list]);
    const tapped = (instance2.child as FiberLike).child ?? instance2;
    expect(countSwipeInstances(instance2, card.id)).toBe(3);
    expect(countSwipeInstances(instance1, card.id)).toBe(3);
    expect(countSwipeInstances(otherInstance, other.id)).toBe(1);
    expect(root.type).toBe('View');
    expect(tapped).toBeDefined();
  });

  it('returns zero for a missing fiber', () => {
    expect(countSwipeInstances(null, 'x')).toBe(0);
  });
});
