import {
  ON_DEVICE_TIMEOUT_MS,
  createOnDeviceAssistant,
  type OnDeviceAssistant,
  type OnDeviceGenerateRequest,
} from './onDevice';

export type ExpoAiLike = {
  getAvailabilityAsync: () => Promise<{ status?: unknown }>;
  generateAsync: (
    input: string,
    options: Record<string, unknown>,
  ) => Promise<{ value?: unknown }>;
};

export type OnDeviceDeps = {
  getNativeModule: () => unknown;
  loadAi: () => Promise<ExpoAiLike>;
};

export async function detectOnDeviceAssistant(
  deps: OnDeviceDeps,
): Promise<OnDeviceAssistant | null> {
  try {
    if (!deps.getNativeModule()) return null;
    const ai = await deps.loadAi();
    const availability = await ai.getAvailabilityAsync();
    if (availability?.status !== 'available') return null;
    return createOnDeviceAssistant(async (request: OnDeviceGenerateRequest) => {
      const options: Record<string, unknown> = {
        instructions: request.instructions,
        timeoutMs: ON_DEVICE_TIMEOUT_MS,
      };
      if (request.schema) options.schema = request.schema;
      const result = await ai.generateAsync(request.prompt, options);
      return result?.value;
    });
  } catch {
    return null;
  }
}

let cached: Promise<OnDeviceAssistant | null> | null = null;

export async function resolveOnDeviceAssistant(
  enabled: boolean,
  load: () => Promise<OnDeviceAssistant | null>,
): Promise<OnDeviceAssistant | null> {
  if (!enabled) return null;
  return load();
}

export function loadOnDeviceAssistant(): Promise<OnDeviceAssistant | null> {
  if (!cached) {
    cached = detectOnDeviceAssistant({
      getNativeModule: () => {
        const expo = require('expo') as {
          requireOptionalNativeModule?: (name: string) => unknown;
        };
        return expo.requireOptionalNativeModule?.('ExpoAI');
      },
      loadAi: async () => require('expo-ai') as unknown as ExpoAiLike,
    });
  }
  return cached;
}
