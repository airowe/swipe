import { describe, expect, it, mock } from 'bun:test';
import { createElement, useEffect, useLayoutEffect, useState } from 'react';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderTree } from '../../testing/renderTree';
import type { SwipeImpl } from './types';

mock.module('react-native', () => reactNativeStub);
const { VersionProbe } = await import('./VersionProbe');

function fail(): never {
  throw new Error('version is broken');
}

const working: SwipeImpl = () => createElement('View');
const throwsInRender: SwipeImpl = () => fail();
const throwsInLayoutEffect: SwipeImpl = () => {
  useLayoutEffect(() => fail());
  return null;
};
function FailsInEffect(): null {
  useEffect(() => fail());
  return null;
}
const throwsInEffect: SwipeImpl = () => FailsInEffect();
const throwsInChildEffect: SwipeImpl = () => createElement(FailsInEffect);
const throwsAfterItsEffectSetsState: SwipeImpl = () => {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => setLoaded(true), []);
  return loaded ? fail() : null;
};

function firstResult(impl: SwipeImpl): Promise<boolean> {
  return new Promise((resolve) => {
    const tree = renderTree(
      createElement(VersionProbe, {
        impl,
        props: {},
        onResult: (ok: boolean) => {
          resolve(ok);
          tree.unmount();
        },
      }),
    );
  });
}

describe('VersionProbe', () => {
  it.each([
    { name: 'renders', impl: working, ok: true },
    { name: 'throws while rendering', impl: throwsInRender, ok: false },
    { name: 'throws in a layout effect', impl: throwsInLayoutEffect, ok: false },
    { name: 'throws in an effect', impl: throwsInEffect, ok: false },
    { name: 'throws in the effect of a component it renders', impl: throwsInChildEffect, ok: false },
    { name: 'throws once its effect has set state', impl: throwsAfterItsEffectSetsState, ok: false },
  ])('answers $ok first for a version that $name', async ({ impl, ok }) => {
    expect(await firstResult(impl)).toBe(ok);
  });
});
