import type { PreviewState } from './previewState';

const UNREACHABLE = /network request failed|fetch failed|unable to connect|econnrefused/i;
const PREFIX = /^Swipe: (?:redesign|polling|keep) failed: /;

export function errorMessage(error: unknown, serverUrl: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (UNREACHABLE.test(raw)) {
    return `Can't reach the Swipe server at ${serverUrl}. Is it running?`;
  }
  return raw.replace(PREFIX, '');
}

export function warmingText(warm: number, total: number): string {
  return `Warming up Nexus… ${warm} of ${total} workers ready`;
}

export function showRetry(state: PreviewState): boolean {
  if (state.status === 'error') return true;
  return state.status === 'ready' && state.versions.length === 0;
}
