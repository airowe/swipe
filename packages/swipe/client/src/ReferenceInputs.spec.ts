import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { announcements, reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import type { PanelReference, PanelReferenceSheet } from './panelReference';
import type { ReferenceImage } from './referenceImage';

mock.module('react-native', () => reactNativeStub);
const { ReferenceInputs } = await import('./ReferenceInputs');

const PHOTO: ReferenceImage = { base64: 'cGhvdG8=', mimeType: 'image/png', width: 10, height: 10 };
const SCREEN = { id: 'screen-1', appName: 'Shop', mobbinUrl: 'https://mobbin.com/s/1' };
const mobbinReply = {
  image: { base64: 'bW9iYmlu', mimeType: 'image/png', width: 10, height: 10 },
  inspiration: { appName: SCREEN.appName, mobbinUrl: SCREEN.mobbinUrl },
};
const realFetch = globalThis.fetch;
let answerMobbin: (response: Response) => void = () => {};

function settle(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
  globalThis.fetch = (() => new Promise<Response>((resolve) => (answerMobbin = resolve))) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function openInputs(picked: ReferenceImage | null, pickImage = async () => picked) {
  const references: Array<PanelReference | null> = [];
  const sheets: Array<PanelReferenceSheet | null> = [];
  const props: Parameters<typeof ReferenceInputs>[0] = {
    testIDPrefix: 'insert',
    serverUrl: 'http://127.0.0.1:9',
    metroOrigin: null,
    pickImage,
    mobbinEnabled: true,
    reference: null,
    onReferenceChange: (next) => references.push(next),
    sheet: 'Inspiration',
    onSheetChange: (next) => sheets.push(next),
  };
  const inputs = renderHook(() => ReferenceInputs(props));
  const find = (matches: Parameters<typeof findElement>[1]) => findElement(inputs.current, matches);
  return { references, sheets, find };
}

describe('ReferenceInputs with a Mobbin screen still loading', () => {
  it.each<{ name: string; picked: ReferenceImage | null; kinds: Array<PanelReference['kind']> }>([
    { name: 'keeps the photo picked meanwhile', picked: PHOTO, kinds: ['photo'] },
    { name: 'attaches the screen when no photo was picked', picked: null, kinds: ['inspiration'] },
  ])('$name', async ({ picked, kinds }) => {
    const { references, find } = openInputs(picked);
    const chosen = (find((item) => 'onChoose' in item)?.onChoose as (screen: typeof SCREEN) => Promise<void>)(SCREEN);
    await settle();
    (find((item) => item.testID === 'insert-image')?.onPress as () => void)();
    await settle();
    answerMobbin(Response.json(mobbinReply));
    await chosen;
    expect(references.map((reference) => reference?.kind)).toEqual(kinds);
  });
});

describe('ReferenceInputs errors', () => {
  it('speaks why a photo could not be attached', async () => {
    announcements.length = 0;
    const { find } = openInputs(null, async () => {
      throw new Error('Photos are not allowed');
    });
    (find((item) => item.testID === 'insert-image')?.onPress as () => void)();
    await settle();
    expect(announcements).toEqual(['Photos are not allowed']);
  });
});
