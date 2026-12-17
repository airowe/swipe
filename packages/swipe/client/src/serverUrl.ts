export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4318';
const SERVER_PORT = 4318;

export function metroOriginFromScriptUrl(scriptUrl?: string | null): string | null {
  if (!scriptUrl) return null;
  try {
    return new URL(scriptUrl).origin;
  } catch {
    return null;
  }
}

export function serverUrlFromScriptUrl(scriptUrl?: string | null): string {
  const origin = metroOriginFromScriptUrl(scriptUrl);
  if (!origin) return DEFAULT_SERVER_URL;
  const host = new URL(origin).hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return DEFAULT_SERVER_URL;
  return `http://${host}:${SERVER_PORT}`;
}

export function currentScriptUrl(): string | null {
  try {
    const rn = require('react-native') as {
      NativeModules?: { SourceCode?: { scriptURL?: string } };
    };
    const fromNative = rn.NativeModules?.SourceCode?.scriptURL;
    if (typeof fromNative === 'string' && fromNative.length > 0) return fromNative;
  } catch {
    // fall through to the dev server helper
  }
  try {
    const getDevServer = require('react-native/Libraries/Core/Devtools/getDevServer') as {
      default?: () => { fullBundleUrl?: string | null };
    };
    const url = getDevServer.default?.()?.fullBundleUrl;
    if (typeof url === 'string' && url.length > 0) return url;
  } catch {
    // no dev server information available
  }
  return null;
}
