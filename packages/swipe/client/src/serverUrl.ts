export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4318';
const SERVER_PORT = 4318;

type PlatformInfo = { OS: string; constants?: { Fingerprint?: string } };

function currentPlatform(): PlatformInfo | null {
  try {
    return (require('react-native') as { Platform?: PlatformInfo }).Platform ?? null;
  } catch {
    return null;
  }
}

// On an Android emulator 127.0.0.1 is the emulator itself. The build names and
// addresses are the ones React Native uses to find Metro (AndroidInfoHelpers).
export function localServerUrl(platform: PlatformInfo | null = currentPlatform()): string {
  if (platform?.OS !== 'android') return DEFAULT_SERVER_URL;
  const build = platform.constants?.Fingerprint ?? '';
  if (build.includes('vbox')) return `http://10.0.3.2:${SERVER_PORT}`;
  if (build.includes('generic') || build.startsWith('google/sdk_gphone')) return `http://10.0.2.2:${SERVER_PORT}`;
  return DEFAULT_SERVER_URL;
}

export function metroOriginFromScriptUrl(scriptUrl?: string | null): string | null {
  // A bundle built into the app (assets:// or file://) did not come from Metro.
  if (!scriptUrl || !/^https?:/.test(scriptUrl)) return null;
  try {
    return new URL(scriptUrl).origin;
  } catch {
    return null;
  }
}

export function serverUrlFromScriptUrl(scriptUrl?: string | null, local = localServerUrl()): string {
  const origin = metroOriginFromScriptUrl(scriptUrl);
  if (!origin) return local;
  const host = new URL(origin).hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return local;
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
