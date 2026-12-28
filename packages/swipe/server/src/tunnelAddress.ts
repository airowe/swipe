import { Resolver } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';

export type AddressCheck = (url: string) => Promise<boolean>;

export type AddressCheckDeps = {
  isPublished: (hostname: string) => Promise<boolean>;
  requestStatus: (url: string) => Promise<number>;
};

const DNS_TIMEOUT_MS = 2_000;
const REQUEST_TIMEOUT_MS = 5_000;
const NOT_PUBLISHED = new Set(['ENOTFOUND', 'ENODATA']);

async function isPublished(hostname: string): Promise<boolean> {
  const zone = hostname.split('.').slice(-2).join('.');
  const system = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 });
  const [nameServer] = await system.resolveNs(zone);
  const authoritative = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 });
  authoritative.setServers(await system.resolve4(nameServer));
  try {
    return (await authoritative.resolve4(hostname)).length > 0;
  } catch (error) {
    if (NOT_PUBLISHED.has((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
}

function requestStatus(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(url, { timeout: REQUEST_TIMEOUT_MS }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end();
  });
}

// Asks the zone's own name servers first. An ordinary lookup of a name that is not
// published yet is cached as missing, and a phone behind the same resolver gets that answer.
export function createAddressCheck(deps: AddressCheckDeps = { isPublished, requestStatus }): AddressCheck {
  return async (url) => {
    const published = await deps.isPublished(new URL(url).hostname).catch(() => true);
    if (!published) return false;
    const status = await deps.requestStatus(`${url}/healthz`).catch(() => null);
    return status !== null && status < 500;
  };
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish);
  });
}

export async function waitForAddresses(
  urls: string[],
  options: { check: AddressCheck; waitMs: number; intervalMs: number; signal?: AbortSignal },
): Promise<boolean> {
  const { check, intervalMs, signal } = options;
  const deadline = Date.now() + options.waitMs;
  let waiting = urls;
  while (!signal?.aborted) {
    const answers = await Promise.all(waiting.map(check));
    waiting = waiting.filter((_url, index) => !answers[index]);
    if (waiting.length === 0) return true;
    if (Date.now() + intervalMs > deadline) return false;
    await pause(intervalMs, signal);
  }
  return false;
}
