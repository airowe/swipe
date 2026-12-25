import { afterEach, describe, expect, it, mock } from 'bun:test';
import { reactNativeStub, setWindow } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { useFontScale } = await import('./useFontScale');

afterEach(() => setWindow());

describe('useFontScale', () => {
  it('follows the text size of the phone', () => {
    const hook = renderHook(() => useFontScale());
    expect(hook.current).toBe(1);
    setWindow({ fontScale: 3.1 });
    hook.rerender();
    expect(hook.current).toBe(3.1);
    hook.unmount();
  });
});
