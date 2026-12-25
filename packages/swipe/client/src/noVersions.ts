import type { PreviewState } from './previewState';

export type FinishedPreview = Pick<PreviewState, 'status' | 'versions' | 'question' | 'failureReason'>;

const GENERAL_ADVICE = 'Try again or change the description.';

export function noVersionsReason({ status, versions, question, failureReason }: FinishedPreview): string | null {
  const nothingCameBack = status === 'ready' && versions.length === 0 && question === null;
  return nothingCameBack && failureReason ? failureReason : null;
}

export function noVersionsText(what: 'versions' | 'screens', preview: FinishedPreview): string {
  return `No usable ${what} came back. ${noVersionsReason(preview) ?? GENERAL_ADVICE}`;
}
