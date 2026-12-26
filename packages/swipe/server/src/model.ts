export const NEXUS_MODEL = 'auto';
export const APPLE_MODEL = 'apple';
// The cheapest Claude Code model, and quick enough to swipe.
export const DEFAULT_CLAUDE_MODEL = 'haiku';

// The name becomes a claude argument, so it must not look like a flag.
const MODEL_NAME = /^[A-Za-z0-9][\w./:@[\]-]*$/;

export function isModelName(name: string): boolean {
  return MODEL_NAME.test(name);
}

export function modelLabel(model: string): string {
  if (model === NEXUS_MODEL) return 'Nexus pool';
  if (model === APPLE_MODEL) return "Apple's on-device model";
  return `Claude Code (${model})`;
}

export function nexusConnection(statusOutput: string): string | undefined {
  return /^Connection:\s*(\S+)/m.exec(statusOutput)?.[1];
}

export function resolveModel(requested: string | undefined): string {
  return requested ?? DEFAULT_CLAUDE_MODEL;
}
