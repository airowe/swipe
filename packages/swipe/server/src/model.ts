import type { Runner } from './prMode';

export const NEXUS_MODEL = 'auto';
export const APPLE_MODEL = 'apple';
// Used when Nexus is not connected: the cheapest Claude Code model, and quick enough to swipe.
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

export async function resolveModel(options: {
  requested: string | undefined;
  cwd: string;
  run: Runner;
}): Promise<string> {
  if (options.requested !== undefined) return options.requested;
  const status = await options.run('nexus', ['claude', 'status'], { cwd: options.cwd });
  const connected = status.code === 0 && nexusConnection(status.stdout)?.toLowerCase() === 'on';
  return connected ? NEXUS_MODEL : DEFAULT_CLAUDE_MODEL;
}
