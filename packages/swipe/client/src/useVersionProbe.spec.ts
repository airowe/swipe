import { afterEach, beforeEach, describe, expect, it, jest, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';
import type { VersionPayload } from './redesignClient';
import { registerComponent } from './registry';
import type { SwipeMeta } from './types';

mock.module('react-native', () => reactNativeStub);
const { useVersionProbe } = await import('./useVersionProbe');

const meta: SwipeMeta = {
  id: 'src/Card.tsx#Card',
  file: '/app/src/Card.tsx',
  relativeFile: 'src/Card.tsx',
  name: 'Card',
  signature: '',
  imports: [],
};
const version = (index: number): VersionPayload => ({
  index,
  code: `exports.Card = function Card() { return ${index}; };`,
  source: '',
  signature: '',
  name: 'Card',
  direction: `Version ${index}`,
});

const RESTORE_WAIT_MS = 550;
const realConsoleError = console.error;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function settle(ms = 5): Promise<void> {
  await flush();
  jest.advanceTimersByTime(ms);
  await flush();
}

beforeEach(() => {
  jest.useFakeTimers();
  registerComponent(meta, () => null);
});

afterEach(() => {
  jest.useRealTimers();
  console.error = realConsoleError;
});

describe('useVersionProbe', () => {
  it('renders two versions asked for at once one after the other and answers both', async () => {
    const prober = renderHook(() => useVersionProbe());
    const answers: Record<string, boolean> = {};
    void prober.current.prepareVersion(meta, version(1)).then((impl) => (answers.first = impl !== null));
    void prober.current.prepareVersion(meta, version(2)).then((impl) => (answers.second = impl !== null));
    await settle();
    expect(prober.current.probe?.impl({})).toBe(1);
    prober.current.probe?.finish(false);
    await settle();
    expect(prober.current.probe?.impl({})).toBe(2);
    prober.current.probe?.finish(true);
    await settle();
    expect(answers).toEqual({ first: false, second: true });
    expect(prober.current.probe).toBeNull();
    prober.unmount();
  });

  it('keeps render errors quiet for a version probed just after another one', async () => {
    const prober = renderHook(() => useVersionProbe());
    void prober.current.prepareVersion(meta, version(1));
    await settle();
    prober.current.probe?.finish(true);
    await settle(RESTORE_WAIT_MS - 100);
    expect(console.error).not.toBe(realConsoleError);
    void prober.current.prepareVersion(meta, version(2));
    await settle(150);
    expect(prober.current.probe).not.toBeNull();
    expect(console.error).not.toBe(realConsoleError);
    prober.current.probe?.finish(true);
    await settle(RESTORE_WAIT_MS);
    expect(console.error).toBe(realConsoleError);
    prober.unmount();
  });

  it('drops a version that never finishes rendering and moves on to the next one', async () => {
    const limitMs = 20;
    const prober = renderHook(() => useVersionProbe(limitMs));
    const stuck = prober.current.prepareVersion(meta, version(1));
    void prober.current.prepareVersion(meta, version(2));
    await settle(limitMs);
    expect(await stuck).toBeNull();
    await settle();
    expect(prober.current.probe?.impl({})).toBe(2);
    prober.unmount();
  });

  it('ignores a second result for a version that already answered', async () => {
    const prober = renderHook(() => useVersionProbe());
    void prober.current.prepareVersion(meta, version(1));
    await settle();
    const finishFirst = prober.current.probe?.finish;
    finishFirst?.(true);
    void prober.current.prepareVersion(meta, version(2));
    await settle();
    finishFirst?.(false);
    await settle();
    expect(prober.current.probe?.impl({})).toBe(2);
    prober.unmount();
  });
});
