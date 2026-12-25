import { beforeEach, describe, expect, it } from 'bun:test';
import type { SwipeImpl, SwipeMeta } from './types';

const meta: SwipeMeta = {
  id: 'src/components/Card.tsx#Card',
  file: '/project/src/components/Card.tsx',
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: '',
  imports: [],
};

const implA: SwipeImpl = () => 'A';
const implB: SwipeImpl = () => 'B';

type RegistryModule = typeof import('./registry');

async function freshRegistry(): Promise<RegistryModule> {
  const mod = (await import(`./registry?t=${Math.random()}`)) as RegistryModule;
  return mod;
}

describe('registry', () => {
  it('registers a component and lists it', async () => {
    const { registerComponent, getComponent, getComponentList } = await freshRegistry();
    registerComponent(meta, implA);
    expect(getComponent(meta.id)?.current).toBe(implA);
    expect(getComponentList().map((entry: { meta: SwipeMeta }) => entry.meta.id)).toEqual([
      meta.id,
    ]);
  });

  it('swaps the current implementation and notifies subscribers', async () => {
    const { registerComponent, swapComponent, getComponent, subscribe } =
      await freshRegistry();
    registerComponent(meta, implA);
    let calls = 0;
    subscribe(() => {
      calls += 1;
    });
    swapComponent(meta.id, implB);
    expect(getComponent(meta.id)?.current).toBe(implB);
    expect(getComponent(meta.id)?.original).toBe(implA);
    expect(calls).toBe(1);
  });

  it('restores the original implementation on reset', async () => {
    const { registerComponent, swapComponent, resetComponent, getComponent } =
      await freshRegistry();
    registerComponent(meta, implA);
    swapComponent(meta.id, implB);
    resetComponent(meta.id);
    expect(getComponent(meta.id)?.current).toBe(implA);
  });

  it('replaces the implementation on re-registration after a hot reload', async () => {
    const { registerComponent, getComponent, getComponentList } = await freshRegistry();
    registerComponent(meta, implA);
    registerComponent(meta, implB);
    expect(getComponentList()).toHaveLength(1);
    expect(getComponent(meta.id)?.current).toBe(implB);
  });

  it('throws when swapping a component that was never registered', async () => {
    const { swapComponent } = await freshRegistry();
    expect(() => swapComponent('nope#Nope', implB)).toThrow(/unknown component/i);
  });

  it('stops notifying after unsubscribe', async () => {
    const { registerComponent, swapComponent, subscribe } = await freshRegistry();
    registerComponent(meta, implA);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    unsubscribe();
    swapComponent(meta.id, implB);
    expect(calls).toBe(0);
  });

  it('tracks the hook signature of the current implementation across swaps', async () => {
    const { registerComponent, swapComponent, resetComponent, getCurrentSignature } =
      await freshRegistry();
    registerComponent({ ...meta, signature: 'useState(0)' }, implA);
    const altMeta = {
      ...meta,
      id: 'src/components/CardAlt.tsx#CardAlt',
      signature: 'useState(0)|useRef(null)',
    };
    registerComponent(altMeta, implB);
    swapComponent(meta.id, implB);
    expect(getCurrentSignature(meta.id)).toBe('useState(0)|useRef(null)');
    swapComponent(meta.id, () => 'unknown');
    expect(getCurrentSignature(meta.id)).toBe('');
    resetComponent(meta.id);
    expect(getCurrentSignature(meta.id)).toBe('useState(0)');
  });

  it('unwraps a swipe-wrapped component passed to swap', async () => {
    const { registerComponent, swapComponent, getComponent } = await freshRegistry();
    registerComponent(meta, implA);
    const altMeta = {
      ...meta,
      id: 'src/components/CardAlt.tsx#CardAlt',
      signature: 'useState(1)',
    };
    registerComponent(altMeta, implB);
    const wrappedAlt = Object.assign(() => 'wrapper', { __swipeMeta: altMeta }) as SwipeImpl;
    swapComponent(meta.id, wrappedAlt);
    expect(getComponent(meta.id)?.current).toBe(implB);
    expect(getComponent(meta.id)?.currentSignature).toBe('useState(1)');
  });

  it('remembers the last props rendered for a component', async () => {
    const { recordProps, getLastProps } = await freshRegistry();
    expect(getLastProps(meta.id)).toBeUndefined();
    recordProps(meta.id, { title: 'hi' });
    expect(getLastProps(meta.id)).toEqual({ title: 'hi' });
  });
});

beforeEach(() => {});

describe('getCurrentView', () => {
  it('returns the same object until the component changes', async () => {
    const { registerComponent, swapComponent, resetComponent, getCurrentView } =
      await freshRegistry();
    registerComponent(meta, implA);
    const original = getCurrentView(meta.id);
    expect(original).toEqual({ impl: implA, signature: meta.signature });
    expect(getCurrentView(meta.id)).toBe(original);

    swapComponent(meta.id, implB, 'useState(0)');
    const swapped = getCurrentView(meta.id);
    expect(swapped).toEqual({ impl: implB, signature: 'useState(0)' });
    expect(getCurrentView(meta.id)).toBe(swapped);

    resetComponent(meta.id);
    expect(getCurrentView(meta.id)).toEqual({ impl: implA, signature: meta.signature });
  });

  it('keeps the object when a swap shows what is already showing', async () => {
    const { registerComponent, swapComponent, resetComponent, getCurrentView } =
      await freshRegistry();
    registerComponent(meta, implA);
    const original = getCurrentView(meta.id);
    resetComponent(meta.id);
    expect(getCurrentView(meta.id)).toBe(original);

    swapComponent(meta.id, implB, meta.signature);
    const swapped = getCurrentView(meta.id);
    swapComponent(meta.id, implB, meta.signature);
    expect(getCurrentView(meta.id)).toBe(swapped);
  });

  it('changes when only the hook signature changes', async () => {
    const { registerComponent, swapComponent, getCurrentView } = await freshRegistry();
    registerComponent(meta, implA);
    swapComponent(meta.id, implA, 'useState(1)');
    expect(getCurrentView(meta.id)).toEqual({ impl: implA, signature: 'useState(1)' });
  });

  it('shows the new implementation when a module registers again', async () => {
    const { registerComponent, getCurrentView } = await freshRegistry();
    registerComponent(meta, implA);
    registerComponent({ ...meta, signature: 'useMemo()' }, implB);
    expect(getCurrentView(meta.id)).toEqual({ impl: implB, signature: 'useMemo()' });
  });

  it('is undefined for an unknown component', async () => {
    const { getCurrentView } = await freshRegistry();
    expect(getCurrentView('missing')).toBeUndefined();
  });
});
