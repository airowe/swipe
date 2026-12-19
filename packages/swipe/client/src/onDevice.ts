export type OnDeviceSchema = Record<string, unknown>;

export type OnDeviceGenerateRequest = {
  instructions: string;
  prompt: string;
  schema?: OnDeviceSchema;
};

export type OnDeviceGenerate = (request: OnDeviceGenerateRequest) => Promise<unknown>;

export type ComponentContext = {
  name: string;
  file: string;
  props?: Record<string, unknown>;
};

export type OnDeviceAssistant = {
  cleanupTranscript: (transcript: string) => Promise<string | null>;
  suggestRequests: (context: ComponentContext) => Promise<string[] | null>;
};

export const ON_DEVICE_TIMEOUT_MS = 8000;
export const REQUEST_CHIP_COUNT = 3;
export const MAX_CLEANUP_LENGTH = 240;
export const MAX_CHIP_LENGTH = 60;

const MAX_PROPS = 6;
const MAX_PROP_VALUE_LENGTH = 40;

export const CHIPS_SCHEMA: OnDeviceSchema = {
  type: 'object',
  properties: {
    chips: {
      type: 'array',
      items: { type: 'string' },
      minItems: REQUEST_CHIP_COUNT,
      maxItems: REQUEST_CHIP_COUNT,
    },
  },
  required: ['chips'],
  additionalProperties: false,
};

const CLEANUP_INSTRUCTIONS =
  'You clean up voice transcripts for a UI design tool. The user spoke a request to change one app component. ' +
  "Rewrite the transcript as one short, clear, specific request that keeps the user's intent and details. " +
  'Remove filler words, false starts and repeated words, and fix punctuation and capitalization. ' +
  'Do not add requirements the user did not say. Reply with the rewritten request only.';

const CHIPS_INSTRUCTIONS =
  'You suggest next requests for a UI design tool. The user selected one app component and will ask for a visual redesign. ' +
  'Suggest three different, short, concrete changes they could ask for, specific to this component. ' +
  'Each chip is at most six words, sentence case, no trailing period, no quotes. Reply with exactly three chips.';

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function summarizeProps(props: Record<string, unknown> | undefined): string {
  if (!props) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(props)) {
    if (parts.length >= MAX_PROPS) break;
    if (typeof value === 'string') {
      const trimmed = value.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;
      parts.push(`${key}: ${truncate(trimmed, MAX_PROP_VALUE_LENGTH)}`);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      parts.push(`${key}: ${String(value)}`);
    }
  }
  return parts.join(', ');
}

export function cleanupRequest(transcript: string): OnDeviceGenerateRequest {
  return { instructions: CLEANUP_INSTRUCTIONS, prompt: transcript };
}

export function chipsRequest(context: ComponentContext): OnDeviceGenerateRequest {
  const props = summarizeProps(context.props);
  const lines = [`Component: ${context.name}`, `File: ${context.file}`];
  if (props) lines.push(`Props: ${props}`);
  return {
    instructions: CHIPS_INSTRUCTIONS,
    prompt: lines.join('\n'),
    schema: CHIPS_SCHEMA,
  };
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ['“', '”'],
  ];
  for (const [open, close] of pairs) {
    if (trimmed.length >= 2 && trimmed.startsWith(open) && trimmed.endsWith(close)) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

export function parseCleanupResult(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = normalizeText(stripWrappingQuotes(normalizeText(value)));
  if (!cleaned || cleaned.length > MAX_CLEANUP_LENGTH) return null;
  return cleaned;
}

export function parseChipsResult(value: unknown): string[] | null {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const chips = (parsed as { chips?: unknown }).chips;
  if (!Array.isArray(chips) || chips.length !== REQUEST_CHIP_COUNT) return null;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const chip of chips) {
    if (typeof chip !== 'string') return null;
    const cleaned = normalizeText(stripWrappingQuotes(normalizeText(chip)));
    if (!cleaned || cleaned.length > MAX_CHIP_LENGTH) return null;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

async function withTimeout<T>(pending: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createOnDeviceAssistant(
  generate: OnDeviceGenerate,
  timeoutMs = ON_DEVICE_TIMEOUT_MS,
): OnDeviceAssistant {
  const run = async (request: OnDeviceGenerateRequest): Promise<unknown> => {
    try {
      const pending = Promise.resolve().then(() => generate(request));
      pending.catch(() => {});
      return await withTimeout(pending, timeoutMs);
    } catch {
      return null;
    }
  };
  return {
    async cleanupTranscript(transcript: string) {
      const cleaned = transcript.trim();
      if (!cleaned) return null;
      return parseCleanupResult(await run(cleanupRequest(cleaned)));
    },
    async suggestRequests(context: ComponentContext) {
      return parseChipsResult(await run(chipsRequest(context)));
    },
  };
}
