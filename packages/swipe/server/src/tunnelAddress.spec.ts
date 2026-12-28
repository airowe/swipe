import { describe, expect, it } from 'bun:test';
import { createAddressCheck, waitForAddresses } from './tunnelAddress';

const URL_A = 'https://a-tunnel.trycloudflare.com';
const URL_B = 'https://b-tunnel.trycloudflare.com';

describe('createAddressCheck', () => {
  it.each([
    [200, true],
    [401, true],
    [502, false],
    [530, false],
  ])('treats status %i from a published address as answering: %p', async (status, answers) => {
    const requested: string[] = [];
    const check = createAddressCheck({
      isPublished: async () => true,
      requestStatus: async (url) => {
        requested.push(url);
        return status;
      },
    });
    expect(await check(URL_A)).toBe(answers);
    expect(requested).toEqual([`${URL_A}/healthz`]);
  });

  it('never looks up an unpublished name the ordinary way, which would cache the miss', async () => {
    const names: string[] = [];
    let requests = 0;
    const check = createAddressCheck({
      isPublished: async (hostname) => {
        names.push(hostname);
        return false;
      },
      requestStatus: async () => {
        requests += 1;
        return 200;
      },
    });
    expect(await check(URL_A)).toBe(false);
    expect(names).toEqual(['a-tunnel.trycloudflare.com']);
    expect(requests).toBe(0);
  });

  it('asks the address itself when the name servers cannot be reached', async () => {
    const check = createAddressCheck({
      isPublished: async () => {
        throw new Error('queryNs ECONNREFUSED');
      },
      requestStatus: async () => 200,
    });
    expect(await check(URL_A)).toBe(true);
  });

  it('reports a request that fails as not answering', async () => {
    const check = createAddressCheck({
      isPublished: async () => true,
      requestStatus: async () => {
        throw new Error('fetch failed');
      },
    });
    expect(await check(URL_A)).toBe(false);
  });
});

describe('waitForAddresses', () => {
  it('waits until every address has answered once', async () => {
    const calls: string[] = [];
    const answered = await waitForAddresses([URL_A, URL_B], {
      check: async (url) => {
        calls.push(url);
        return url === URL_A || calls.filter((call) => call === URL_B).length === 3;
      },
      waitMs: 1_000,
      intervalMs: 1,
    });
    expect(answered).toBe(true);
    expect(calls.filter((call) => call === URL_A)).toHaveLength(1);
    expect(calls.filter((call) => call === URL_B)).toHaveLength(3);
  });

  it('gives up after the wait', async () => {
    let checks = 0;
    const answered = await waitForAddresses([URL_A], {
      check: async () => {
        checks += 1;
        return false;
      },
      waitMs: 20,
      intervalMs: 5,
    });
    expect(answered).toBe(false);
    expect(checks).toBeGreaterThan(1);
  });

  it('stops checking when aborted', async () => {
    const abort = new AbortController();
    let checks = 0;
    const answered = await waitForAddresses([URL_A], {
      check: async () => {
        checks += 1;
        abort.abort();
        return false;
      },
      waitMs: Infinity,
      intervalMs: 60_000,
      signal: abort.signal,
    });
    expect(answered).toBe(false);
    expect(checks).toBe(1);
  });
});
