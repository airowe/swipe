import { linkHost, parseLinkMessage } from './linkClient';
import { referencePayload, type ReferencePayload } from './redesignClient';
import { inspirationLabel, type ReferenceImage } from './referenceImage';

export type PanelReferenceInput = 'Photo' | 'Link' | 'Inspiration';

export type PanelReferenceSheet = Exclude<PanelReferenceInput, 'Photo'>;

export type PanelReference =
  | { kind: 'photo'; image: ReferenceImage }
  | { kind: 'link'; image: ReferenceImage; url: string }
  | { kind: 'inspiration'; image: ReferenceImage };

export type PanelReferenceAvailability = { photo: boolean; mobbin: boolean };

export function panelReferenceInputs({ photo, mobbin }: PanelReferenceAvailability): PanelReferenceInput[] {
  return [...(photo ? (['Photo'] as const) : []), 'Link', ...(mobbin ? (['Inspiration'] as const) : [])];
}

// Mobbin can drop out while the sheet is open (server restarted without --mobbin).
export function visibleReferenceSheet(
  sheet: PanelReferenceSheet | null,
  inputs: readonly PanelReferenceInput[],
): PanelReferenceSheet | null {
  return sheet !== null && inputs.includes(sheet) ? sheet : null;
}

export function toggleReferenceSheet(
  current: PanelReferenceSheet | null,
  next: PanelReferenceSheet,
): PanelReferenceSheet | null {
  return current === next ? null : next;
}

export function referenceLinkUrl(text: string): string | null {
  return parseLinkMessage(text)?.url ?? null;
}

export function panelReferenceLabel(reference: PanelReference): string {
  switch (reference.kind) {
    case 'photo':
      return `Photo · ${reference.image.width}×${reference.image.height}`;
    case 'link':
      return `Screenshot of ${linkHost(reference.url)}`;
    case 'inspiration':
      return inspirationLabel(reference.image) ?? 'Mobbin inspiration';
  }
}

export function panelReferencePayload(reference: PanelReference | null): ReferencePayload {
  return referencePayload(reference?.image ?? null);
}
