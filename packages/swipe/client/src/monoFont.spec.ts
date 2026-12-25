import { describe, expect, it, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';

mock.module('react-native', () => reactNativeStub);
const { monoFont } = await import('./monoFont');

describe('monoFont', () => {
  it.each([
    { platform: 'ios', font: 'Menlo' },
    { platform: 'android', font: 'monospace' },
  ])('names a fixed-width font $platform has', ({ platform, font }) => {
    const realPlatform = reactNativeStub.Platform.OS;
    reactNativeStub.Platform.OS = platform;
    const named = monoFont();
    reactNativeStub.Platform.OS = realPlatform;
    expect(named).toBe(font);
  });
});
