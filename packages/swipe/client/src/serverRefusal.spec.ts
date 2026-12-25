import { afterEach, describe, expect, it } from 'bun:test';
import { fetchAdjustModel, keepAdjust, keepDelete, previewAdjust } from './adjustClient';
import { inspectApp, startAppJob } from './appClient';
import { startInsert } from './insertClient';
import { fetchLinkScreenshot } from './linkClient';
import { searchLuce } from './luceClient';
import { fetchMobbinImage, searchMobbin } from './mobbinClient';
import { searchOpenUi } from './openUiClient';
import { clearPairing, getPairing, setPairing } from './pairing';
import { fetchPoolStatus, keepVersion, pollRedesign, startRedesign } from './redesignClient';
import { searchReusables } from './reusablesClient';
import { startScreen } from './screenClient';
import { transcribeVoice } from './voiceClient';

const serverUrl = 'https://swipe.example.com';
const token = 'test-token';
const pairing = { serverUrl, token };
const PROXY_PAGE = '<html>Sign in to continue</html>';

type Call = (fetchFn: typeof fetch) => Promise<unknown>;
const input = { serverUrl, token } as never;
const calls: Array<{ name: string; call: Call }> = [
  { name: 'health', call: (fetchFn) => fetchPoolStatus(serverUrl, fetchFn, token) },
  { name: 'redesign', call: (fetchFn) => startRedesign(input, fetchFn) },
  { name: 'polling', call: (fetchFn) => pollRedesign(serverUrl, 'job-1', 0, fetchFn, token) },
  { name: 'keep', call: (fetchFn) => keepVersion(serverUrl, 'job-1', 0, fetchFn, token) },
  { name: 'adjust inspect', call: (fetchFn) => fetchAdjustModel(serverUrl, {} as never, fetchFn, token) },
  { name: 'adjust preview', call: (fetchFn) => previewAdjust(input, fetchFn) },
  { name: 'adjust keep', call: (fetchFn) => keepAdjust(input, fetchFn) },
  { name: 'delete', call: (fetchFn) => keepDelete(input, fetchFn) },
  { name: 'app inspect', call: (fetchFn) => inspectApp(serverUrl, fetchFn, token) },
  { name: 'app job', call: (fetchFn) => startAppJob(serverUrl, { kind: 'theme', relativeFile: 'a.ts' }, fetchFn, token) },
  { name: 'insert', call: (fetchFn) => startInsert(serverUrl, {} as never, fetchFn, token) },
  { name: 'new screen', call: (fetchFn) => startScreen(serverUrl, {} as never, fetchFn, token) },
  { name: 'link', call: (fetchFn) => fetchLinkScreenshot(serverUrl, 'https://example.com', token, fetchFn) },
  { name: 'Mobbin search', call: (fetchFn) => searchMobbin(serverUrl, { query: 'a', platform: 'ios' }, token, fetchFn) },
  { name: 'Mobbin image', call: (fetchFn) => fetchMobbinImage(serverUrl, 'screen-1', token, fetchFn) },
  { name: 'Open UI search', call: (fetchFn) => searchOpenUi(serverUrl, {}, fetchFn, token) },
  { name: 'Reusables search', call: (fetchFn) => searchReusables(serverUrl, {}, fetchFn, token) },
  { name: 'Luce search', call: (fetchFn) => searchLuce(serverUrl, {}, fetchFn, token) },
  {
    name: 'transcription',
    call: (fetchFn) => transcribeVoice(serverUrl, { bytes: new Uint8Array(1), mimeType: 'audio/wav' } as never, token, fetchFn),
  },
];

const answering = (response: () => Response) => (async () => response()) as unknown as typeof fetch;

afterEach(clearPairing);

describe.each(calls)('a 401 for $name', ({ name, call }) => {
  it('unpairs when the Swipe server refuses the token', async () => {
    setPairing(pairing);
    const refused = answering(() => Response.json({ error: 'unauthorized' }, { status: 401 }));
    await expect(call(refused)).rejects.toThrow(`Swipe: ${name} failed: unauthorized`);
    expect(getPairing()).toBeNull();
  });

  it('stays paired when a proxy in front of the server answered', async () => {
    setPairing(pairing);
    const refused = answering(() => new Response(PROXY_PAGE, { status: 401 }));
    await expect(call(refused)).rejects.toThrow(`Swipe: ${name} failed: HTTP 401`);
    expect(getPairing()).toEqual(pairing);
  });
});
