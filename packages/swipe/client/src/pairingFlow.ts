import {
  exchangePairingCode,
  hydratePairing,
  setPairing,
  type Pairing,
  type PairingBootstrap,
} from './pairing';
import type { PairingStorage } from './pairingStorage';
import { serverUrlFromScriptUrl } from './serverUrl';

export type PairingFlowInput = {
  serverUrlProp?: string;
  bootstrap: PairingBootstrap | null;
  scriptUrl: string | null;
  storage: PairingStorage | null;
  exchange?: (serverUrl: string, code: string) => Promise<Pairing>;
  now?: number;
};

export type PairingFlowResult = {
  source: 'stored' | 'bootstrap' | 'none' | 'error';
  serverUrl: string;
  notice: string | null;
  pairing: Pairing | null;
};

function hostOf(serverUrl: string): string {
  try {
    return new URL(serverUrl).host;
  } catch {
    return serverUrl;
  }
}

export async function resolvePairingFlow(input: PairingFlowInput): Promise<PairingFlowResult> {
  const targetServerUrl =
    input.serverUrlProp ?? input.bootstrap?.serverUrl ?? serverUrlFromScriptUrl(input.scriptUrl);
  if (input.storage) {
    const restored = await hydratePairing(targetServerUrl, input.now);
    if (restored) {
      return { source: 'stored', serverUrl: restored.serverUrl, notice: null, pairing: restored };
    }
  }
  if (input.bootstrap?.code && !input.serverUrlProp) {
    const exchange = input.exchange ?? exchangePairingCode;
    try {
      const paired = await exchange(input.bootstrap.serverUrl, input.bootstrap.code);
      setPairing(paired);
      return {
        source: 'bootstrap',
        serverUrl: paired.serverUrl,
        notice: `Paired with Swipe at ${hostOf(paired.serverUrl)}`,
        pairing: paired,
      };
    } catch (error) {
      return {
        source: 'error',
        serverUrl: input.bootstrap.serverUrl,
        notice: error instanceof Error ? error.message : String(error),
        pairing: null,
      };
    }
  }
  return { source: 'none', serverUrl: targetServerUrl, notice: null, pairing: null };
}
