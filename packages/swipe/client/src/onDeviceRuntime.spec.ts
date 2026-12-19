import { describe, expect, it } from 'bun:test';
import { ON_DEVICE_TIMEOUT_MS } from './onDevice';
import { detectOnDeviceAssistant, type ExpoAiLike } from './onDeviceRuntime';

function aiReturning(
  availability: { status: string },
  value: unknown = 'Make it warmer.',
): { ai: ExpoAiLike; calls: Array<{ input: string; options: Record<string, unknown> }> } {
  const calls: Array<{ input: string; options: Record<string, unknown> }> = [];
  const ai: ExpoAiLike = {
    getAvailabilityAsync: async () => availability,
    generateAsync: async (input, options) => {
      calls.push({ input, options });
      return { value };
    },
  };
  return { ai, calls };
}

describe('detectOnDeviceAssistant', () => {
  it('returns null in Expo Go even when the native module and model are available', async () => {
    let loaded = false;
    const assistant = await detectOnDeviceAssistant({
      isExpoGo: () => true,
      getNativeModule: () => ({ present: true }),
      loadAi: async () => {
        loaded = true;
        return aiReturning({ status: 'available' }).ai;
      },
    });
    expect(assistant).toBeNull();
    expect(loaded).toBe(false);
  });

  it('returns null without loading expo-ai when the native module is absent (Expo Go)', async () => {
    let loaded = false;
    const assistant = await detectOnDeviceAssistant({
      isExpoGo: () => false,
      getNativeModule: () => null,
      loadAi: async () => {
        loaded = true;
        return aiReturning({ status: 'available' }).ai;
      },
    });
    expect(assistant).toBeNull();
    expect(loaded).toBe(false);
  });

  it.each(['downloadable', 'downloading', 'not-ready', 'unavailable'])(
    'returns null when the model availability is %s',
    async (status) => {
      const { ai, calls } = aiReturning({ status });
      const assistant = await detectOnDeviceAssistant({
        isExpoGo: () => false,
        getNativeModule: () => ({ present: true }),
        loadAi: async () => ai,
      });
      expect(assistant).toBeNull();
      expect(calls.length).toBe(0);
    },
  );

  it('returns null when loading expo-ai or the availability check throws', async () => {
    const loadThrows = await detectOnDeviceAssistant({
      isExpoGo: () => false,
      getNativeModule: () => ({ present: true }),
      loadAi: async () => {
        throw new Error('missing module');
      },
    });
    expect(loadThrows).toBeNull();
    const availabilityThrows = await detectOnDeviceAssistant({
      isExpoGo: () => false,
      getNativeModule: () => ({ present: true }),
      loadAi: async () => ({
        getAvailabilityAsync: async () => {
          throw new Error('bridge failed');
        },
        generateAsync: async () => ({ value: '' }),
      }),
    });
    expect(availabilityThrows).toBeNull();
  });

  it('runs both local jobs through the native model when it is available', async () => {
    const { ai, calls } = aiReturning({ status: 'available' }, 'Make the price bigger.');
    const assistant = await detectOnDeviceAssistant({
      isExpoGo: () => false,
      getNativeModule: () => ({ present: true }),
      loadAi: async () => ai,
    });
    expect(assistant).not.toBeNull();
    expect(await assistant?.cleanupTranscript('um make the price bigger')).toBe('Make the price bigger.');
    expect(calls.length).toBe(1);
    expect(calls[0].input).toBe('um make the price bigger');
    expect(calls[0].options.instructions).toBeTruthy();
    expect(calls[0].options.timeoutMs).toBe(ON_DEVICE_TIMEOUT_MS);
    expect(calls[0].options.schema).toBeUndefined();
  });

  it('passes the chip schema and returns parsed chips', async () => {
    const chips = ['Make the price bigger', 'Soften the card corners', 'Add a subtle shadow'];
    const { ai, calls } = aiReturning({ status: 'available' }, { chips });
    const assistant = await detectOnDeviceAssistant({
      isExpoGo: () => false,
      getNativeModule: () => ({ present: true }),
      loadAi: async () => ai,
    });
    expect(
      await assistant?.suggestRequests({ name: 'ProductCard', file: 'src/components/ProductCard.tsx' }),
    ).toEqual(chips);
    expect(calls[0].options.schema).toBeDefined();
  });
});
