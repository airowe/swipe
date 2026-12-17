import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_SERVER_URL,
  metroOriginFromScriptUrl,
  serverUrlFromScriptUrl,
} from './serverUrl';

describe('serverUrlFromScriptUrl', () => {
  it.each([
    ['http://192.168.86.43:8081/index.bundle?platform=ios&dev=true', 'http://192.168.86.43:4318'],
    ['http://10.0.0.7:8082/index.bundle', 'http://10.0.0.7:4318'],
    ['http://127.0.0.1:8081/index.bundle', DEFAULT_SERVER_URL],
    ['http://localhost:8081/index.bundle', DEFAULT_SERVER_URL],
  ])('derives the server url from %p', (scriptUrl, expected) => {
    expect(serverUrlFromScriptUrl(scriptUrl)).toBe(expected);
  });

  it.each([null, undefined, '', 'not a url'])('falls back to localhost for %p', (scriptUrl) => {
    expect(serverUrlFromScriptUrl(scriptUrl)).toBe(DEFAULT_SERVER_URL);
  });
});

describe('metroOriginFromScriptUrl', () => {
  it('keeps the metro host and port', () => {
    expect(metroOriginFromScriptUrl('http://192.168.86.43:8081/index.bundle')).toBe(
      'http://192.168.86.43:8081',
    );
    expect(metroOriginFromScriptUrl('http://127.0.0.1:8081/index.bundle')).toBe(
      'http://127.0.0.1:8081',
    );
  });

  it('returns null when there is no usable url', () => {
    expect(metroOriginFromScriptUrl(null)).toBeNull();
    expect(metroOriginFromScriptUrl('nope')).toBeNull();
  });
});
