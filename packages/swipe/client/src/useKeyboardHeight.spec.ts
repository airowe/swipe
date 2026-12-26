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

  it.each([
    { label: 'Android with a gesture bar', platform: 'android', below: 24, expected: KEYBOARD + 24 },
    { label: 'Android with three navigation buttons', platform: 'android', below: 48, expected: KEYBOARD + 48 },
    { label: 'Android with no navigation bar', platform: 'android', below: 0, expected: KEYBOARD },
    { label: 'Android with another app below in split screen', platform: 'android', below: 400, expected: KEYBOARD },
    { label: 'iOS, which counts the home indicator', platform: 'ios', below: 34, expected: KEYBOARD },
  ])('reaches the top of the keyboard on $label', async ({ platform, below, expected }) => {
    reactNativeStub.Platform.OS = platform;
    const hook = renderHook(() => useKeyboardHeight());
    const screenHeight = reactNativeStub.Dimensions.get().height;
    emitKeyboard(platform === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', KEYBOARD, screenHeight - below - KEYBOARD);
    await Promise.resolve();
    expect(hook.current).toBe(expected);
    hook.unmount();
  });
});
