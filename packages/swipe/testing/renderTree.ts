import { mock } from 'bun:test';
import type { ReactElement } from 'react';

const ignore = () => {};
const nativeObject = () => ({});
const DEFAULT_EVENT_PRIORITY = 32;

mock.module('react-native/setup-env', () => ({}));
mock.module('react-native/react-private-interface', () => ({
  createPublicInstance: nativeObject,
  createPublicRootInstance: nativeObject,
  createPublicTextInstance: nativeObject,
  createAttributePayload: () => null,
  diffAttributePayloads: () => null,
  deepFreezeAndThrowOnMutationInDev: ignore,
  dispatchNativeEvent: ignore,
  RawEventEmitter: { emit: ignore },
  ReactFiberErrorDialog: { showErrorDialog: () => false },
  ReactNativeFeatureFlags: new Proxy({}, { get: () => () => false }),
  ReactNativeViewConfigRegistry: { get: (name: string) => ({ uiViewClassName: name, validAttributes: {} }) },
  fabricUIManager: {
    createNode: nativeObject,
    createChildSet: () => [],
    appendChild: ignore,
    appendChildToSet: ignore,
    cloneNodeWithNewChildren: nativeObject,
    cloneNodeWithNewProps: nativeObject,
    cloneNodeWithNewChildrenAndProps: nativeObject,
    completeRoot: ignore,
    registerEventHandler: ignore,
    unstable_DefaultEventPriority: DEFAULT_EVENT_PRIORITY,
    unstable_getCurrentEventPriority: () => DEFAULT_EVENT_PRIORITY,
  },
}));

type RootOptions = Record<'onCaughtError' | 'onUncaughtError' | 'onRecoverableError', () => void>;
type FabricRenderer = {
  render: (
    element: ReactElement | null,
    surface: number,
    callback: null,
    concurrentRoot: boolean,
    options: RootOptions,
  ) => void;
  stopSurface: (surface: number) => void;
};

(globalThis as { __DEV__?: boolean }).__DEV__ = true;
const fabric = require('react-native/Libraries/Renderer/implementations/ReactFabric-dev') as FabricRenderer;

const FIRST_SURFACE = 1;
const SURFACE_STEP = 10;
let nextSurface = FIRST_SURFACE;

// Renders a whole tree with React Native's own renderer over a native side that
// does nothing, so commits, effects and error boundaries behave as in the app.
export function renderTree(element: ReactElement): { unmount: () => void } {
  const surface = nextSurface;
  nextSurface += SURFACE_STEP;
  fabric.render(element, surface, null, true, {
    onCaughtError: ignore,
    onUncaughtError: ignore,
    onRecoverableError: ignore,
  });
  return { unmount: () => fabric.stopSurface(surface) };
}
