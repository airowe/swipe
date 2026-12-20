import type { OnDeviceAssistant } from './onDevice';
import {
  detectOnDeviceAssistant,
  type ExpoAiLike,
  type OnDeviceRuntimeLoader,
} from './onDeviceRuntime';

type ExpoLike = {
  requireOptionalNativeModule?: (name: string) => unknown;
};

export function expoAiNativeModule(expo: unknown): unknown {
  const api = expo as ExpoLike | null | undefined;
  return api?.requireOptionalNativeModule?.('ExpoAI') ?? null;
}

let cached: Promise<OnDeviceAssistant | null> | null = null;

export const loadOnDeviceAssistant: OnDeviceRuntimeLoader = () => {
  if (!cached) {
    cached = detectOnDeviceAssistant({
      getNativeModule: () => expoAiNativeModule(require('expo')),
      loadAi: async () => require('expo-ai') as unknown as ExpoAiLike,
    });
  }
  return cached;
};
