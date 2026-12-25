import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';
import { clearPairing, setPairing } from './pairing';
import { DEFAULT_SERVER_URL } from './serverUrl';

mock.module('react-native', () => reactNativeStub);
const { usePoolStatus } = await import('./usePoolStatus');

const REMOTE = 'https://swipe.example.com';
const realFetch = globalThis.fetch;
let asked: string[] = [];

function settle(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
  asked = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const { origin } = new URL(String(input));
    asked.push(origin);
    if (origin === REMOTE) throw new Error('Network request failed');
    return Response.json({ ready: true, warm: 4, total: 4 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  clearPairing();
});

describe('usePoolStatus when the server stops answering', () => {
  it('falls back to the local server when the app is not paired', async () => {
    const changes: string[] = [];
    const onServerUrlChange = (url: string) => void changes.push(url);
    const hook = renderHook(() => usePoolStatus(REMOTE, null, onServerUrlChange));
    await settle();
    hook.unmount();
    expect(changes).toEqual([DEFAULT_SERVER_URL]);
  });

  it('falls back to the address an Android emulator has for the Mac', async () => {
    const platform = reactNativeStub.Platform as { OS: string; constants?: { Fingerprint: string } };
    platform.OS = 'android';
    platform.constants = { Fingerprint: 'google/sdk_gphone64_arm64/emu64a:16/BP22/1:userdebug/dev-keys' };
    const changes: string[] = [];
    const onServerUrlChange = (url: string) => void changes.push(url);
    const hook = renderHook(() => usePoolStatus(REMOTE, null, onServerUrlChange));
    await settle();
    hook.unmount();
    platform.OS = 'ios';
    delete platform.constants;
    expect(changes).toEqual(['http://10.0.2.2:4318']);
  });

  it('stays with the server the app is paired with and says it is unreachable', async () => {
    setPairing({ serverUrl: REMOTE, token: 'test-token' });
    const changes: string[] = [];
    const onServerUrlChange = (url: string) => void changes.push(url);
    const hook = renderHook(() => usePoolStatus(REMOTE, null, onServerUrlChange));
    await settle();
    hook.unmount();
    expect(changes).toEqual([]);
    expect(asked).toEqual([REMOTE]);
    expect(hook.current.unreachable).toContain(`Can't reach the Swipe server at ${REMOTE}`);
  });
});
