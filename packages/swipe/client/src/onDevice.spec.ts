import { describe, expect, it } from 'bun:test';
import {
  CHIPS_SCHEMA,
  MAX_CHIP_LENGTH,
  MAX_CLEANUP_LENGTH,
  REQUEST_CHIP_COUNT,
  createOnDeviceAssistant,
  parseChipsResult,
  parseCleanupResult,
  summarizeProps,
  type OnDeviceGenerate,
  type OnDeviceGenerateRequest,
} from './onDevice';

describe('summarizeProps', () => {
  it('lists primitive props and skips functions, objects and missing values', () => {
    const summary = summarizeProps({
      title: 'Citrus Grove Candle',
      price: 28,
      bestseller: true,
      onPress: () => null,
      nested: { a: 1 },
      missing: undefined,
    });
    expect(summary).toBe('title: Citrus Grove Candle, price: 28, bestseller: true');
  });

  it('truncates long strings and caps the number of props', () => {
    const long = 'x'.repeat(80);
    const summary = summarizeProps({
      description: long,
      a: 1,
      b: 2,
      c: 3,
      d: 4,
      e: 5,
      f: 6,
    });
    expect(summary).not.toContain(long);
    expect(summary).toContain('…');
    expect(summary.split(', ').length).toBe(6);
  });

  it('returns an empty string when there are no usable props', () => {
    expect(summarizeProps(undefined)).toBe('');
    expect(summarizeProps({})).toBe('');
    expect(summarizeProps({ onPress: () => null })).toBe('');
  });
});

describe('parseCleanupResult', () => {
  it('trims the reply and strips wrapping quotes', () => {
    expect(parseCleanupResult('  "Make the price bigger."  ')).toBe('Make the price bigger.');
    expect(parseCleanupResult("'Make the price bigger'")).toBe('Make the price bigger');
  });

  it('collapses whitespace and newlines', () => {
    expect(parseCleanupResult('Make the\n  price   bigger')).toBe('Make the price bigger');
  });

  it('rejects empty, non-string and overlong replies', () => {
    expect(parseCleanupResult('')).toBeNull();
    expect(parseCleanupResult('   ')).toBeNull();
    expect(parseCleanupResult(42)).toBeNull();
    expect(parseCleanupResult(null)).toBeNull();
    expect(parseCleanupResult('a'.repeat(MAX_CLEANUP_LENGTH + 1))).toBeNull();
  });
});

describe('parseChipsResult', () => {
  const valid = ['Make the price bigger', 'Soften the card corners', 'Add a subtle shadow'];

  it('accepts a schema object with three chips', () => {
    expect(parseChipsResult({ chips: valid })).toEqual(valid);
  });

  it('accepts JSON text with three chips', () => {
    expect(parseChipsResult(JSON.stringify({ chips: valid }))).toEqual(valid);
  });

  it('trims chips and strips wrapping quotes', () => {
    expect(parseChipsResult({ chips: [' "Make the price bigger" ', 'Soften the card corners ', 'Add a subtle shadow'] })).toEqual(valid);
  });

  it('rejects the wrong number of chips, blanks, duplicates and overlong chips', () => {
    expect(REQUEST_CHIP_COUNT).toBe(3);
    expect(parseChipsResult({ chips: valid.slice(0, 2) })).toBeNull();
    expect(parseChipsResult({ chips: [...valid, 'One more'] })).toBeNull();
    expect(parseChipsResult({ chips: [valid[0], '', valid[2]] })).toBeNull();
    expect(parseChipsResult({ chips: [valid[0], valid[0], valid[2]] })).toBeNull();
    expect(parseChipsResult({ chips: [valid[0], valid[1], 'x'.repeat(MAX_CHIP_LENGTH + 1)] })).toBeNull();
  });

  it('rejects malformed values', () => {
    expect(parseChipsResult(null)).toBeNull();
    expect(parseChipsResult('not json')).toBeNull();
    expect(parseChipsResult({ chips: 'nope' })).toBeNull();
    expect(parseChipsResult({ other: valid })).toBeNull();
  });
});

function recorder(result: unknown) {
  const calls: OnDeviceGenerateRequest[] = [];
  const generate: OnDeviceGenerate = async (request) => {
    calls.push(request);
    return result;
  };
  return { calls, generate };
}

describe('createOnDeviceAssistant cleanupTranscript', () => {
  it('asks the model to rewrite the transcript and returns the cleaned request', async () => {
    const { calls, generate } = recorder('Make the price bigger.');
    const assistant = createOnDeviceAssistant(generate);
    expect(await assistant.cleanupTranscript('  um make the price bigger  ')).toBe('Make the price bigger.');
    expect(calls.length).toBe(1);
    expect(calls[0].prompt).toBe('um make the price bigger');
    expect(calls[0].instructions.toLowerCase()).toContain('transcript');
    expect(calls[0].schema).toBeUndefined();
  });

  it('does not call the model for an empty transcript', async () => {
    const { calls, generate } = recorder('Make it warmer.');
    const assistant = createOnDeviceAssistant(generate);
    expect(await assistant.cleanupTranscript('   ')).toBeNull();
    expect(calls.length).toBe(0);
  });

  it('returns null when the model fails or returns an unusable reply', async () => {
    const failing = createOnDeviceAssistant(async () => {
      throw new Error('model unavailable');
    });
    expect(await failing.cleanupTranscript('make it warmer')).toBeNull();
    const empty = createOnDeviceAssistant(async () => '');
    expect(await empty.cleanupTranscript('make it warmer')).toBeNull();
  });

  it('returns null when the model does not answer in time', async () => {
    const slow: OnDeviceGenerate = () => new Promise((resolve) => setTimeout(() => resolve('late'), 60));
    const assistant = createOnDeviceAssistant(slow, 10);
    expect(await assistant.cleanupTranscript('make it warmer')).toBeNull();
  });
});

describe('createOnDeviceAssistant suggestRequests', () => {
  const chips = ['Make the price bigger', 'Soften the card corners', 'Add a subtle shadow'];

  it('sends the component context and chip schema and returns three chips', async () => {
    const { calls, generate } = recorder({ chips });
    const assistant = createOnDeviceAssistant(generate);
    const result = await assistant.suggestRequests({
      name: 'ProductCard',
      file: 'src/components/ProductCard.tsx',
      props: { title: 'Citrus Grove Candle', price: 28 },
    });
    expect(result).toEqual(chips);
    expect(calls.length).toBe(1);
    expect(calls[0].schema).toEqual(CHIPS_SCHEMA);
    expect(calls[0].prompt).toContain('ProductCard');
    expect(calls[0].prompt).toContain('src/components/ProductCard.tsx');
    expect(calls[0].prompt).toContain('title: Citrus Grove Candle');
    expect(calls[0].instructions.toLowerCase()).toContain('three');
  });

  it('omits the props line when there are no usable props', async () => {
    const { calls, generate } = recorder({ chips });
    const assistant = createOnDeviceAssistant(generate);
    await assistant.suggestRequests({ name: 'TagRow', file: 'src/components/TagRow.tsx' });
    expect(calls[0].prompt).not.toContain('Props:');
  });

  it('returns null when the model fails or returns invalid chips', async () => {
    const failing = createOnDeviceAssistant(async () => {
      throw new Error('model unavailable');
    });
    expect(
      await failing.suggestRequests({ name: 'ProductCard', file: 'src/components/ProductCard.tsx' }),
    ).toBeNull();
    const invalid = createOnDeviceAssistant(async () => ({ chips: ['only one'] }));
    expect(
      await invalid.suggestRequests({ name: 'ProductCard', file: 'src/components/ProductCard.tsx' }),
    ).toBeNull();
  });
});
