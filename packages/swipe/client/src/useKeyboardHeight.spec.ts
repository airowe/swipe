import { afterEach, describe, expect, it, mock } from 'bun:test';
import { emitKeyboard, reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { useKeyboardHeight } = await import('./useKeyboardHeight');

const realPlatform = reactNativeStub.Platform.OS;
const KEYBOARD = 300;
const EMOJI_PANEL = 340;

afterEach(() => {
  reactNativeStub.Platform.OS = realPlatform;
});

describe('useKeyboardHeight', () => {
  it.each([
    { platform: 'ios', show: 'keyboardWillShow', hide: 'keyboardWillHide' },
    { platform: 'android', show: 'keyboardDidShow', hide: 'keyboardDidHide' },
  ])('follows the keyboard with the events $platform sends', async ({ platform, show, hide }) => {
    reactNativeStub.Platform.OS = platform;
    const hook = renderHook(() => useKeyboardHeight());
    expect(hook.current).toBe(0);
    for (const height of [KEYBOARD, EMOJI_PANEL]) {
      emitKeyboard(show, height);
      await Promise.resolve();
      expect(hook.current).toBe(height);
    }
    emitKeyboard(hide, 0);
    await Promise.resolve();
    expect(hook.current).toBe(0);
    hook.unmount();
  });
});
