import type { AppAction } from '../../shared/app';
import type { PreviewState } from './previewState';

export type AppPanelKind = Exclude<AppAction, 'Screen'>;

export function readyStatusText(readyCount: number, awaitingReply: boolean): string {
  if (readyCount > 0) return `${readyCount} version${readyCount === 1 ? '' : 's'} ready`;
  return awaitingReply ? 'Reply above to continue' : 'No usable versions. Try again.';
}

export function voiceHint(available: boolean, recording: boolean): string | null {
  if (!available) return 'Voice unavailable';
  return recording ? 'Recording…' : null;
}

export type AppStatusInput = {
  kind: AppPanelKind;
  status: PreviewState['status'];
  readyCount: number;
  keepingFile: string;
};

export function appStatusText({ kind, status, readyCount, keepingFile }: AppStatusInput): string | null {
  if (status === 'keeping') return `Writing ${keepingFile}…`;
  if (status === 'streaming') return kind === 'Theme' ? 'Asking for four themes…' : 'Asking for four layouts…';
  if (status === 'ready' && readyCount === 0) return 'No usable versions came back.';
  return null;
}

export function showNavigationNote(kind: AppPanelKind, readyCount: number): boolean {
  return kind === 'Navigation' && readyCount === 0;
}
