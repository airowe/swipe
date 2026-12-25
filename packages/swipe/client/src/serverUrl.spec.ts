import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_SERVER_URL,
  localServerUrl,
  metroOriginFromScriptUrl,
  serverUrlFromScriptUrl,
} from './serverUrl';

const EMULATOR_SERVER = 'http://10.0.2.2:4318';

describe('serverUrlFromScriptUrl', () => {
  it.each([
    ['http://192.168.1.20:8081/index.bundle?platform=ios&dev=true', 'http://192.168.1.20:4318'],
    ['http://10.0.0.7:8082/index.bundle', 'http://10.0.0.7:4318'],
    ['http://127.0.0.1:8081/index.bundle', DEFAULT_SERVER_URL],
    ['http://localhost:8081/index.bundle', DEFAULT_SERVER_URL],
  ])('derives the server url from %p', (scriptUrl, expected) => {
    expect(serverUrlFromScriptUrl(scriptUrl)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    'not a url',
    'assets://index.android.bundle',
    'file:///app/main.jsbundle',
  ])('falls back to localhost for %p', (scriptUrl) => {
    expect(serverUrlFromScriptUrl(scriptUrl)).toBe(DEFAULT_SERVER_URL);
  });

  it('reaches the Mac from an Android emulator whose Metro is on its own loopback', () => {
    expect(serverUrlFromScriptUrl('http://localhost:8081/index.bundle', EMULATOR_SERVER)).toBe(EMULATOR_SERVER);
  });
});

describe('localServerUrl', () => {
  it.each([
    ['google/sdk_gphone64_arm64/emu64a:16/BP22/1:userdebug/dev-keys', EMULATOR_SERVER],
    ['Android/sdk_x86/generic_x86:9/PSR1/2:userdebug/test-keys', EMULATOR_SERVER],
    ['google/vbox86p/vbox86p:11/RQ1A/3:userdebug/test-keys', 'http://10.0.3.2:4318'],
    ['google/oriole/oriole:16/BP2A/4:user/release-keys', DEFAULT_SERVER_URL],
  ])('uses the address of the Mac that Android build %p has', (Fingerprint, expected) => {
    expect(localServerUrl({ OS: 'android', constants: { Fingerprint } })).toBe(expected);
  });

  it('is the loopback on iOS', () => {
    expect(localServerUrl({ OS: 'ios', constants: {} })).toBe(DEFAULT_SERVER_URL);
  });
});

describe('metroOriginFromScriptUrl', () => {
  it('keeps the metro host and port', () => {
    expect(metroOriginFromScriptUrl('http://192.168.1.20:8081/index.bundle')).toBe(
      'http://192.168.1.20:8081',
    );
    expect(metroOriginFromScriptUrl('http://127.0.0.1:8081/index.bundle')).toBe(
      'http://127.0.0.1:8081',
    );
  });

  it('returns null when there is no usable url', () => {
    expect(metroOriginFromScriptUrl(null)).toBeNull();
    expect(metroOriginFromScriptUrl('nope')).toBeNull();
    expect(metroOriginFromScriptUrl('assets://index.android.bundle')).toBeNull();
  });
});
