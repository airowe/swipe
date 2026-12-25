import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';
import { noVersionsText } from './noVersions';
import { readyStatusText } from './panelChrome';
import { currentVersion, type KeptVersion, type PreviewState } from './previewState';

// Speaks text that sighted people see appear. It is queued, so VoiceOver finishes what it is saying first.
export function announce(text: string): void {
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
}

export function useAnnounce(text: string | null | undefined): void {
  useEffect(() => {
    if (text) announce(text);
  }, [text]);
}

export function keptAnnouncement({ file, files, pullRequest }: KeptVersion): string {
  const wrote = files && files.length > 1 ? `Kept ${files.length} files` : `Kept ${file}`;
  if (!pullRequest) return wrote;
  return `${wrote}. ${pullRequest.ok ? `Added to pull request #${pullRequest.number}` : pullRequest.error}`;
}

function statusAnnouncement(preview: PreviewState, what: 'versions' | 'screens'): string | null {
  if (preview.error) return preview.error;
  switch (preview.status) {
    case 'streaming':
      return `Making four ${what}…`;
    case 'keeping':
      return 'Saving…';
    case 'kept':
      return preview.kept ? keptAnnouncement(preview.kept) : null;
    case 'ready':
      if (preview.versions.length > 0) return readyStatusText(preview.versions.length, false);
      return preview.question ?? noVersionsText(what, preview);
    default:
      return null;
  }
}

function versionAnnouncement(preview: PreviewState): string | null {
  const version = currentVersion(preview);
  return version ? `Version ${preview.selected + 1} of ${preview.versions.length}, ${version.direction}` : null;
}

// A request's progress, and the version on screen as versions arrive or are stepped through.
export function usePreviewAnnouncements(preview: PreviewState, what: 'versions' | 'screens'): void {
  useAnnounce(versionAnnouncement(preview));
  useAnnounce(statusAnnouncement(preview, what));
}

export function useSearchAnnouncements(results: readonly unknown[] | null, error: string | null, noneText: string): void {
  useAnnounce(error);
  useAnnounce(results && !error ? foundText(results.length, noneText) : null);
}

function foundText(count: number, noneText: string): string {
  if (count === 0) return noneText;
  return `${count} result${count === 1 ? '' : 's'}`;
}
