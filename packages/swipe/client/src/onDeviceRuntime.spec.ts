import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEVICE_TIMEOUT_MS } from './onDevice';
import {
  NO_ON_DEVICE_RUNTIME,
  detectOnDeviceAssistant,
  resolveOnDeviceAssistant,
  resolveOnDeviceLoader,
  type ExpoAiLike,
} from './onDeviceRuntime';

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
  it('returns an assistant in Expo Go when the native module and model are available', async () => {
    let loaded = false;
    const assistant = await detectOnDeviceAssistant({
      getNativeModule: () => ({ present: true }),
      loadAi: async () => {
        loaded = true;
        return aiReturning({ status: 'available' }).ai;
      },
    });
    expect(assistant).not.toBeNull();
    expect(loaded).toBe(true);
  });

  it('returns null without loading expo-ai when the native module is absent (Expo Go)', async () => {
    let loaded = false;
    const assistant = await detectOnDeviceAssistant({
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
          getNativeModule: () => ({ present: true }),
        loadAi: async () => ai,
      });
      expect(assistant).toBeNull();
      expect(calls.length).toBe(0);
    },
  );

  it('returns null when loading expo-ai or the availability check throws', async () => {
    const loadThrows = await detectOnDeviceAssistant({
      getNativeModule: () => ({ present: true }),
      loadAi: async () => {
        throw new Error('missing module');
      },
    });
    expect(loadThrows).toBeNull();
    const availabilityThrows = await detectOnDeviceAssistant({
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
      getNativeModule: () => ({ present: true }),
      loadAi: async () => ai,
    });
    expect(
      await assistant?.suggestRequests({ name: 'ProductCard', file: 'src/components/ProductCard.tsx' }),
    ).toEqual(chips);
    expect(calls[0].options.schema).toBeDefined();
  });
});

describe('resolveOnDeviceAssistant', () => {
  const assistant = { cleanupTranscript: async () => null, suggestRequests: async () => null };

  it('skips the capability check entirely when the onDevice prop is false', async () => {
    let called = false;
    const resolved = await resolveOnDeviceAssistant(false, async () => {
      called = true;
      return assistant;
    });
    expect(resolved).toBeNull();
    expect(called).toBe(false);
  });

  it('uses the capability check result when onDevice is true', async () => {
    let called = false;
    const resolved = await resolveOnDeviceAssistant(true, async () => {
      called = true;
      return assistant;
    });
    expect(resolved).toBe(assistant);
    expect(called).toBe(true);
  });
});

describe('resolveOnDeviceLoader', () => {
  it('falls back to an unavailable runtime when no loader is given', async () => {
    const loader = resolveOnDeviceLoader(undefined);
    expect(loader).toBe(NO_ON_DEVICE_RUNTIME);
    expect(await loader()).toBeNull();
  });

  it('uses the loader it is given', async () => {
    const assistant = { cleanupTranscript: async () => null, suggestRequests: async () => null };
    const loader = async () => assistant;
    expect(resolveOnDeviceLoader(loader)).toBe(loader);
    expect(await resolveOnDeviceLoader(loader)()).toBe(assistant);
  });

  it('resolves no assistant when the default loader is used with onDevice enabled', async () => {
    expect(await resolveOnDeviceAssistant(true, resolveOnDeviceLoader(undefined))).toBeNull();
  });
});

describe('on-device runtime without Expo', () => {
  it('keeps the main on-device runtime free of expo and expo-ai references', () => {
    const source = readFileSync(join(import.meta.dir, 'onDeviceRuntime.ts'), 'utf8');
    expect(source).not.toMatch(/require\(['"]expo/);
    expect(source).not.toMatch(/from ['"]expo/);
  });
});
