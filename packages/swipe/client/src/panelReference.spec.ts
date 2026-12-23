import { describe, expect, it } from 'bun:test';
import {
  panelReferenceInputs,
  panelReferenceLabel,
  panelReferencePayload,
  referenceLinkUrl,
  toggleReferenceSheet,
  visibleReferenceSheet,
  type PanelReference,
  type PanelReferenceInput,
  type PanelReferenceSheet,
} from './panelReference';
import type { ReferenceImage } from './referenceImage';

const IMAGE: ReferenceImage = { base64: 'aGVsbG8=', mimeType: 'image/jpeg', width: 1280, height: 960 };
const NOTES = 'FRAME "Pricing" 390x844';
const INSPIRATION = { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/abc' };
const MOBBIN_IMAGE: ReferenceImage = { ...IMAGE, mimeType: 'image/png', inspiration: INSPIRATION };
const LINK_URL = 'https://www.example.com/pricing';

describe('panelReferenceInputs', () => {
  const cases: Array<[{ photo: boolean; mobbin: boolean }, PanelReferenceInput[]]> = [
    [{ photo: true, mobbin: true }, ['Photo', 'Link', 'Inspiration']],
    [{ photo: true, mobbin: false }, ['Photo', 'Link']],
    [{ photo: false, mobbin: true }, ['Link', 'Inspiration']],
    [{ photo: false, mobbin: false }, ['Link']],
  ];
  for (const [availability, expected] of cases) {
    it(`offers ${expected.join(', ')} for ${JSON.stringify(availability)}`, () => {
      expect(panelReferenceInputs(availability)).toEqual(expected);
    });
  }
});

describe('visibleReferenceSheet', () => {
  const cases: Array<[PanelReferenceSheet | null, PanelReferenceInput[], PanelReferenceSheet | null]> = [
    ['Inspiration', ['Photo', 'Link', 'Inspiration'], 'Inspiration'],
    ['Inspiration', ['Photo', 'Link'], null],
    ['Link', ['Link'], 'Link'],
    [null, ['Photo', 'Link', 'Inspiration'], null],
  ];
  for (const [sheet, inputs, expected] of cases) {
    it(`shows ${String(expected)} when ${String(sheet)} is open and ${inputs.join(', ')} are offered`, () => {
      expect(visibleReferenceSheet(sheet, inputs)).toBe(expected);
    });
  }
});

describe('toggleReferenceSheet', () => {
  const cases: Array<[PanelReferenceSheet | null, PanelReferenceSheet, PanelReferenceSheet | null]> = [
    [null, 'Link', 'Link'],
    ['Link', 'Link', null],
    ['Link', 'Inspiration', 'Inspiration'],
    ['Inspiration', 'Inspiration', null],
  ];
  for (const [current, next, expected] of cases) {
    it(`goes from ${String(current)} to ${String(expected)} when ${next} is tapped`, () => {
      expect(toggleReferenceSheet(current, next)).toBe(expected);
    });
  }
});

describe('referenceLinkUrl', () => {
  const cases: Array<[string, string | null]> = [
    [LINK_URL, LINK_URL],
    [`  ${LINK_URL}  `, LINK_URL],
    [`${LINK_URL}.`, LINK_URL],
    [`see ${LINK_URL} please`, LINK_URL],
    ['example.com/pricing', null],
    ['', null],
    ['   ', null],
  ];
  for (const [text, expected] of cases) {
    it(`reads ${JSON.stringify(expected)} from ${JSON.stringify(text)}`, () => {
      expect(referenceLinkUrl(text)).toBe(expected);
    });
  }
});

describe('panelReferenceLabel', () => {
  const cases: Array<[PanelReference, string]> = [
    [{ kind: 'photo', image: IMAGE }, 'Photo · 1280×960'],
    [{ kind: 'link', image: IMAGE, url: LINK_URL }, 'Screenshot of example.com'],
    [{ kind: 'inspiration', image: MOBBIN_IMAGE }, 'Inspiration: Airbnb (Mobbin)'],
    [{ kind: 'inspiration', image: IMAGE }, 'Mobbin inspiration'],
  ];
  for (const [reference, expected] of cases) {
    it(`labels a ${reference.kind} reference ${JSON.stringify(expected)}`, () => {
      expect(panelReferenceLabel(reference)).toBe(expected);
    });
  }
});

describe('panelReferencePayload', () => {
  it('sends nothing without a reference', () => {
    expect(panelReferencePayload(null)).toEqual({});
  });

  it('sends only the image bytes and type for a photo', () => {
    expect(panelReferencePayload({ kind: 'photo', image: IMAGE })).toEqual({
      image: { base64: IMAGE.base64, mimeType: IMAGE.mimeType },
    });
  });

  it('sends the screenshot notes as referenceNotes for a link', () => {
    expect(panelReferencePayload({ kind: 'link', image: { ...IMAGE, notes: NOTES }, url: LINK_URL })).toEqual({
      image: { base64: IMAGE.base64, mimeType: IMAGE.mimeType },
      referenceNotes: NOTES,
    });
  });

  it('sends the Mobbin source app as inspiration', () => {
    expect(panelReferencePayload({ kind: 'inspiration', image: MOBBIN_IMAGE })).toEqual({
      image: { base64: MOBBIN_IMAGE.base64, mimeType: MOBBIN_IMAGE.mimeType },
      inspiration: INSPIRATION,
    });
  });
});
