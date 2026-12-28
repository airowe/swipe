import type { PreviewState } from './previewState';

const UNREACHABLE = /network request failed|fetch failed|unable to connect|econnrefused/i;
const PREFIX = /^Swipe: (?:[\w ]+? failed: )?/;

export function errorMessage(error: unknown, serverUrl: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/unauthorized/i.test(raw)) {
    return 'Swipe server rejected the token. Restart npx expo-swipe --lan and reload the app. If you paired with a link, open a new link from the computer running Swipe.';
  }
  if (UNREACHABLE.test(raw)) {
    return `Can't reach the Swipe server at ${serverUrl}. Is it running? On a phone, start it with npx expo-swipe --lan on the same Wi-Fi.`;
  }
  return raw.replace(PREFIX, '');
}

export function firstReadyText(ms: number | null): string | null {
  if (ms === null) return null;
  return `first in ${(ms / 1000).toFixed(1)}s`;
}

export function warmingText(warm: number, total: number): string {
  return `Warming up the model… ${warm} of ${total} workers ready`;
}

const SOUND_ANNOTATION = /[\[(][^\])]*[\])]/g;

export function cleanTranscript(text: string): string {
  return text.replace(SOUND_ANNOTATION, ' ').replace(/\s+/g, ' ').trim();
}

export function transcriptionNotice(result: { text: string; durationMs: number }): string {
  if (!cleanTranscript(result.text)) return 'No speech detected — try again.';
  return `Transcribed in ${(result.durationMs / 1000).toFixed(1)}s`;
}

export function bottomOffset(keyboardHeight: number): number {
  return keyboardHeight > 0 ? keyboardHeight + 8 : 24;
}

export function repeatRequest(lastRequest: string | null): string | null {
  const trimmed = lastRequest?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export function showToggleRow(state: { appActionActive: boolean; kept: boolean }): boolean {
  return !state.appActionActive && !state.kept;
}

export function showRetry(state: PreviewState): boolean {
  if (state.status === 'error') return true;
  return state.status === 'ready' && state.versions.length === 0 && !state.question;
}

export function instanceTag(name: string, count: number): string {
  return count > 1 ? `${name} x${count}` : name;
}
