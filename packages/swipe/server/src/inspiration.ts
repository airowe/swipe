import type { PromptInspiration } from './prompt';

const MAX_APP_NAME_CHARS = 120;
const MAX_URL_CHARS = 500;
const MOBBIN_URL = /^https:\/\/(www\.)?mobbin\.com\/[^\s\u0000-\u001f\u007f]*$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

// The one rule for Mobbin attribution: /redesign applies it to what the app
// sends, and search applies it to what Mobbin returns, so the app is never
// offered a screen that /redesign would refuse. Returns an error message.
export function toInspiration(appName: unknown, mobbinUrl: unknown): PromptInspiration | string {
  if (typeof appName !== 'string') return 'inspiration.appName must be a non-empty string';
  const cleanAppName = appName.replace(CONTROL_CHARACTERS, ' ').trim();
  if (!cleanAppName) return 'inspiration.appName must be a non-empty string';
  if (cleanAppName.length > MAX_APP_NAME_CHARS) {
    return `inspiration.appName is too long (max ${MAX_APP_NAME_CHARS} characters)`;
  }
  if (typeof mobbinUrl !== 'string' || mobbinUrl.length > MAX_URL_CHARS || !MOBBIN_URL.test(mobbinUrl)) {
    return 'inspiration.mobbinUrl must be a mobbin.com URL';
  }
  return { appName: cleanAppName, mobbinUrl };
}
