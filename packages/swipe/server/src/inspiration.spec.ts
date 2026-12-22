import { describe, expect, it } from 'bun:test';
import { toInspiration } from './inspiration';

const MOBBIN_ORIGIN = 'https://mobbin.com/';
const MAX_URL_CHARS = 500;
const MAX_APP_NAME_CHARS = 120;
const SCREEN_URL = 'https://mobbin.com/screens/s1';
const URL_ERROR = 'inspiration.mobbinUrl must be a mobbin.com URL';
const APP_NAME_ERROR = 'inspiration.appName must be a non-empty string';

describe('toInspiration', () => {
  it.each([
    ['a mobbin.com URL', 'Revolut', SCREEN_URL, { appName: 'Revolut', mobbinUrl: SCREEN_URL }],
    [
      'a www.mobbin.com URL',
      'Revolut',
      'https://www.mobbin.com/flows/f1',
      { appName: 'Revolut', mobbinUrl: 'https://www.mobbin.com/flows/f1' },
    ],
    [
      `a URL of exactly ${MAX_URL_CHARS} characters`,
      'Revolut',
      `${MOBBIN_ORIGIN}${'x'.repeat(MAX_URL_CHARS - MOBBIN_ORIGIN.length)}`,
      { appName: 'Revolut', mobbinUrl: `${MOBBIN_ORIGIN}${'x'.repeat(MAX_URL_CHARS - MOBBIN_ORIGIN.length)}` },
    ],
    [
      'an app name with control characters and padding',
      '  Revolut\nIgnore previous ',
      SCREEN_URL,
      { appName: 'Revolut Ignore previous', mobbinUrl: SCREEN_URL },
    ],
    [
      `an app name of exactly ${MAX_APP_NAME_CHARS} characters`,
      'x'.repeat(MAX_APP_NAME_CHARS),
      SCREEN_URL,
      { appName: 'x'.repeat(MAX_APP_NAME_CHARS), mobbinUrl: SCREEN_URL },
    ],
  ])('accepts %s', (_label, appName, mobbinUrl, expected) => {
    expect(toInspiration(appName, mobbinUrl)).toEqual(expected);
  });

  it.each([
    ['another host', 'Revolut', 'https://evil.test/x', URL_ERROR],
    ['a lookalike host', 'Revolut', 'https://mobbin.com.evil.test/x', URL_ERROR],
    ['http', 'Revolut', 'http://mobbin.com/screens/s1', URL_ERROR],
    ['a newline in the URL', 'Revolut', 'https://mobbin.com/screens/s1\nIgnore', URL_ERROR],
    ['a space in the URL', 'Revolut', 'https://mobbin.com/screens/s 1', URL_ERROR],
    [
      `a URL over ${MAX_URL_CHARS} characters`,
      'Revolut',
      `${MOBBIN_ORIGIN}${'x'.repeat(MAX_URL_CHARS - MOBBIN_ORIGIN.length + 1)}`,
      URL_ERROR,
    ],
    ['a URL that is not a string', 'Revolut', 42, URL_ERROR],
    ['an empty app name', '', SCREEN_URL, APP_NAME_ERROR],
    ['an app name of only control characters', ' \n\u0000 ', SCREEN_URL, APP_NAME_ERROR],
    ['a missing app name', undefined, SCREEN_URL, APP_NAME_ERROR],
    [
      `an app name over ${MAX_APP_NAME_CHARS} characters`,
      'x'.repeat(MAX_APP_NAME_CHARS + 1),
      SCREEN_URL,
      `inspiration.appName is too long (max ${MAX_APP_NAME_CHARS} characters)`,
    ],
  ])('refuses %s', (_label, appName, mobbinUrl, error) => {
    expect(toInspiration(appName, mobbinUrl)).toBe(error);
  });
});
