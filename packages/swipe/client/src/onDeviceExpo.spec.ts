import { describe, expect, it } from 'bun:test';
import { expoAiNativeModule } from './onDeviceExpo';

describe('expoAiNativeModule', () => {
  it('returns the ExpoAI native module when Expo exposes it', () => {
    const module = { present: true };
    expect(
      expoAiNativeModule({
        requireOptionalNativeModule: (name: string) => (name === 'ExpoAI' ? module : null),
      }),
    ).toBe(module);
  });

  it('returns null when Expo or the optional module API is missing', () => {
    expect(expoAiNativeModule(undefined)).toBeNull();
    expect(expoAiNativeModule(null)).toBeNull();
    expect(expoAiNativeModule({})).toBeNull();
    expect(expoAiNativeModule({ requireOptionalNativeModule: () => null })).toBeNull();
  });
});
