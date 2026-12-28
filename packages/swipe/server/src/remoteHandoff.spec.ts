import { describe, expect, it } from 'bun:test';
import { createDeviceStore } from './devices';
import { buildOneLink } from './pairing';
import { formatOneLinkStartup, handleRemoteKey, probeMetro, probeMetroStatus } from './remote';
import { startRemoteHandoff } from './remoteHandoff';
import type { TunnelProcess, TunnelRunner } from './remote';
import { createMetroProxy, type MetroProxy, type MetroProxyOptions } from './metroProxy';
import { createSwipeServer } from './server';
import { createServer } from 'node:http';

const answers = async () => true;

function fakeRunner(options: { failPort?: number; missing?: boolean; connects?: (args: string[]) => boolean } = {}) {
  const state = {
    starts: [] as string[][],
    stops: 0,
    processes: [] as TunnelProcess[],
  };
  const runner: TunnelRunner = {
    available: async () => !options.missing,
    start: (args, startOptions) => {
      state.starts.push(args);
      const port = args[args.indexOf('--url') + 1];
      let resolveExit: (code: number | null) => void = () => {};
      const exited = new Promise<number | null>((resolve) => {
        resolveExit = resolve;
      });
      const handle: TunnelProcess = {
        exited,
        stop: async () => {
          state.stops += 1;
          resolveExit(0);
        },
      };
      state.processes.push(handle);
      const hostname = port?.endsWith(':8081') || port?.endsWith(':9123')
        ? 'metro-tunnel'
        : 'swipe-tunnel';
      if (options.failPort !== undefined && port?.endsWith(`:${options.failPort}`)) {
        queueMicrotask(() => resolveExit(1));
      } else {
        queueMicrotask(() => {
          startOptions.onLine(`INF |  https://${hostname}.trycloudflare.com  |`);
          if (options.connects?.(args) ?? true) {
            startOptions.onLine('INF Registered tunnel connection connIndex=0 protocol=quic');
          }
        });
      }
      return handle;
    },
  };
  return { runner, state };
}

function fakeProxyFactory(state: {
  proxies: Array<{ options: MetroProxyOptions; closed: boolean }>;
  closedSecrets?: string[];
}) {
  return (options: MetroProxyOptions): MetroProxy => {
    const entry = { options, closed: false };
    state.proxies.push(entry);
    let port = 0;
    return {
      server: {} as MetroProxy['server'],
      listen: async () => {
        port = 9123;
        return port;
      },
      port: () => port,
      closeSecret: (secret) => {
        state.closedSecrets?.push(secret);
      },
      close: async () => {
        entry.closed = true;
      },
    };
  };
}

describe('buildOneLink and formatOneLinkStartup', () => {
  it('builds a dev-build launch link with the manifest URL encoded', () => {
    const link = buildOneLink({
      scheme: 'swipeshop',
      manifestUrl: 'https://metro.trycloudflare.com/m/secret123/',
    });
    expect(link).toBe(
      'swipeshop://?__expo_url=https%3A%2F%2Fmetro.trycloudflare.com%2Fm%2Fsecret123%2F',
    );
    expect(link).not.toContain('token');
  });

  it('prints one link and QR, the addresses and never the token', () => {
    const text = formatOneLinkStartup({
      serverUrl: 'https://swipe.trycloudflare.com',
      metroUrl: 'https://metro.trycloudflare.com/m/secret123/',
      scheme: 'swipeshop',
      code: 'one-time-code',
      ttlMs: 10 * 60_000,
    });
    expect(text).toContain("remote mode: this server can change your app's source");
    expect(text).toContain('[swipe] remote address: https://swipe.trycloudflare.com');
    expect(text).toContain('[swipe] metro address: https://metro.trycloudflare.com/m/secret123/');
    expect(text).toContain(
      '[swipe] hand-off link: swipeshop://?__expo_url=https%3A%2F%2Fmetro.trycloudflare.com%2Fm%2Fsecret123%2F',
    );
    expect(text).toContain('single use, expires in 10 minutes');
    expect(text).toContain('█');
    expect(text).not.toContain('one-time-code');
    expect(text).not.toContain('token');
  });
});

describe('handleRemoteKey', () => {
  it('prints a new link on p, revokes one device on a number and all on r', () => {
    const devices = createDeviceStore({ now: () => 0 });
    const first = devices.redeem(devices.createLink().code)!;
    const second = devices.redeem(devices.createLink().code)!;
    const printed: string[] = [];
    const logs: string[] = [];
    const ctx = {
      createLink: () => devices.createLink(),
      revoke: (id: number) => devices.revoke(id),
      revokeAll: () => devices.revokeAll(),
      printLink: (link: { code: string }) => printed.push(link.code),
      log: (line: string) => logs.push(line),
    };
    expect(handleRemoteKey('p', ctx)).toBe(true);
    expect(printed).toHaveLength(1);
    expect(handleRemoteKey('1', ctx)).toBe(true);
    expect(logs[logs.length - 1]).toBe('[swipe] revoked device 1 (device-1)');
    expect(devices.authenticate(first.token)).toBeNull();
    expect(devices.authenticate(second.token)?.id).toBe(2);
    expect(handleRemoteKey('9', ctx)).toBe(true);
    expect(logs[logs.length - 1]).toBe('[swipe] no device 9');
    expect(handleRemoteKey('r', ctx)).toBe(true);
    expect(logs[logs.length - 1]).toBe('[swipe] revoked all devices (1)');
    expect(devices.authenticate(second.token)).toBeNull();
    expect(handleRemoteKey('x', ctx)).toBe(false);
  });
});

describe('probeMetro', () => {
  it('detects a Metro status response, a non-Metro listener and a closed port', async () => {
    const metro = createServer((req, res) => {
      if (req.url === '/status') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('packager-status:running');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => metro.listen(0, '127.0.0.1', resolve));
    const metroPort = (metro.address() as { port: number }).port;
    expect(await probeMetro(metroPort, '127.0.0.1', 500)).toBe(true);
    expect(await probeMetroStatus(metroPort, '127.0.0.1', 500)).toBe('metro');
    await new Promise<void>((resolve) => metro.close(() => resolve()));

    const other = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('hello');
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const otherPort = (other.address() as { port: number }).port;
    expect(await probeMetro(otherPort, '127.0.0.1', 500)).toBe(false);
    expect(await probeMetroStatus(otherPort, '127.0.0.1', 500)).toBe('other');
    await new Promise<void>((resolve) => other.close(() => resolve()));

    expect(await probeMetro(metroPort, '127.0.0.1', 200)).toBe(false);
    expect(await probeMetroStatus(metroPort, '127.0.0.1', 200)).toBe('closed');
  });
});

describe('startRemoteHandoff', () => {
  it('starts a proxy, a Metro tunnel and a Swipe tunnel and prints one link', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const { runner, state } = fakeRunner();
    const proxyState = { proxies: [] as Array<{ options: MetroProxyOptions; closed: boolean }> };
    const logs: string[] = [];
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices,
      runner,
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => true,
      createProxy: fakeProxyFactory(proxyState),
      log: (line) => logs.push(line),
      timeoutMs: 500,
    });
    expect(handoff.mode).toBe('one-link');
    expect(handoff.tunnels).toHaveLength(2);
    expect(state.starts).toHaveLength(2);
    expect(state.starts[0]).toEqual(['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:9123']);
    expect(state.starts[1]).toEqual(['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:4318']);
    expect(proxyState.proxies).toHaveLength(1);
    const output = logs.join('\n');
    expect(output).toContain('hand-off link: swipeshop://?__expo_url=');
    expect(output).toContain('swipe-tunnel.trycloudflare.com');
    expect(output).toContain('metro-tunnel.trycloudflare.com');
    expect(output).not.toContain('pairing link:');
    const secret = proxyState.proxies[0].options.bootstrapFor(
      handoff.metroUrl!.split('/m/')[1].replace(/\/$/, ''),
    );
    expect(secret?.serverUrl).toBe('https://swipe-tunnel.trycloudflare.com');
    expect(secret?.code).toBeTruthy();
    expect(proxyState.proxies[0].options.publicHost()).toBe('metro-tunnel.trycloudflare.com');

    await handoff.stop();
    expect(state.stops).toBe(2);
    expect(proxyState.proxies[0].closed).toBe(true);
  });

  it('continues with the Swipe server only when Metro is not running', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const { runner, state } = fakeRunner();
    const proxyState = { proxies: [] as Array<{ options: MetroProxyOptions; closed: boolean }> };
    const logs: string[] = [];
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices,
      runner,
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => false,
      createProxy: fakeProxyFactory(proxyState),
      log: (line) => logs.push(line),
      timeoutMs: 500,
    });
    expect(handoff.mode).toBe('pairing-link');
    expect(handoff.metroUrl).toBeNull();
    expect(state.starts).toHaveLength(1);
    expect(proxyState.proxies).toHaveLength(0);
    const output = logs.join('\n');
    expect(output).toContain('[swipe] Metro is not running on 127.0.0.1:8081');
    expect(output).toContain('pairing link: swipeshop://pair?server=');
    expect(output).not.toContain('hand-off link');
    await handoff.stop();
    expect(state.stops).toBe(1);
  });

  it.each([
    ['darwin', "Install it with 'brew install cloudflared' and start again."],
    ['linux', 'Install it from https://pkg.cloudflare.com and start again.'],
  ] as const)('says how to install cloudflared on %s', async (platform, advice) => {
    const logs: string[] = [];
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices: createDeviceStore(),
      runner: fakeRunner({ missing: true }).runner,
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => false,
      createProxy: fakeProxyFactory({ proxies: [] }),
      log: (line) => logs.push(line),
      platform,
    });
    expect(handoff.mode).toBe('none');
    expect(logs[logs.length - 1]).toBe(`[swipe] remote mode is off: cloudflared is not installed. ${advice}`);
  });

  it('starts the ten minutes of the pairing link once the tunnels are up', async () => {
    let now = 0;
    const TUNNEL_WAIT_MS = 90_000;
    const PAIRING_MS = 10 * 60_000;
    const devices = createDeviceStore({ now: () => now, pairingTtlMs: PAIRING_MS });
    const { runner } = fakeRunner();
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices,
      runner: {
        ...runner,
        available: async () => {
          now = TUNNEL_WAIT_MS;
          return true;
        },
      },
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => true,
      createProxy: fakeProxyFactory({ proxies: [] }),
      log: () => {},
    });
    const secret = handoff.metroUrl!.split('/m/')[1].replace(/\/$/, '');
    expect(devices.secretForMetro(secret)?.expiresAt).toBe(TUNNEL_WAIT_MS + PAIRING_MS);
  });

  it('continues with the Swipe server only when the Metro tunnel fails', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const { runner, state } = fakeRunner({ failPort: 9123 });
    const proxyState = { proxies: [] as Array<{ options: MetroProxyOptions; closed: boolean }> };
    const logs: string[] = [];
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices,
      runner,
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => true,
      createProxy: fakeProxyFactory(proxyState),
      log: (line) => logs.push(line),
      timeoutMs: 200,
      retryDelaysMs: [],
    });
    expect(handoff.mode).toBe('pairing-link');
    expect(handoff.metroUrl).toBeNull();
    expect(proxyState.proxies[0].closed).toBe(true);
    expect(logs.join('\n')).toContain('[swipe] Metro tunnel is off');
    await handoff.stop();
    expect(state.stops).toBe(2);
  });

  it('treats an unredeemed hand-off link as the pairing secret and drops the code after redemption or expiry', async () => {
    let now = 1_000;
    const devices = createDeviceStore({ now: () => now, pairingTtlMs: 10 * 60_000 });
    const metro = createServer((req, res) => {
      if ((req.url ?? '').split('?')[0].endsWith('.bundle')) {
        res.writeHead(200, { 'content-type': 'application/javascript' });
        res.end('__d(function(){});\n');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => metro.listen(0, '127.0.0.1', resolve));
    const metroPort = (metro.address() as { port: number }).port;
    const server = createSwipeServer({
      root: process.cwd(),
      token: 'global-token',
      devices,
      ask: async () => '',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const swipePort = (server.address() as { port: number }).port;
    const { runner } = fakeRunner();
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices,
      runner,
      swipePort,
      metroPort,
      scheme: 'swipeshop',
      probeMetro: async () => true,
      createProxy: (options) => createMetroProxy(options),
      log: () => {},
      timeoutMs: 500,
    });
    try {
      const bootstrapOf = (text: string) => {
        const match = /g\.__SWIPE_PAIRING__=(\{.*?\});/.exec(text);
        return match ? (JSON.parse(match[1]) as { serverUrl: string; code?: string }) : null;
      };
      const fetchBundle = (secret: string) =>
        fetch(`http://127.0.0.1:${handoff.proxy!.port()}/m/${secret}/index.bundle`);
      const exchange = (code: string) =>
        fetch(`http://127.0.0.1:${swipePort}/pair/exchange`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        });
      const secret = handoff.metroUrl!.split('/m/')[1].replace(/\/$/, '');

      const first = bootstrapOf(await (await fetchBundle(secret)).text());
      expect(typeof first?.code).toBe('string');
      const repeated = bootstrapOf(await (await fetchBundle(secret)).text());
      expect(repeated?.code).toBe(first?.code);

      const paired = await exchange(first!.code!);
      expect(paired.status).toBe(200);
      const device = (await paired.json()) as { token: string; expiresAt: number };
      expect(device.expiresAt).toBe(now + 24 * 60 * 60_000);

      expect((await exchange(first!.code!)).status).toBe(401);
      const afterRedeem = await fetchBundle(secret);
      expect(afterRedeem.status).toBe(200);
      expect(bootstrapOf(await afterRedeem.text())?.code).toBeUndefined();

      const next = devices.createLink();
      const nextBundle = bootstrapOf(await (await fetchBundle(next.metroSecret)).text());
      expect(typeof nextBundle?.code).toBe('string');
      now += 10 * 60_000 + 1;
      expect((await exchange(nextBundle!.code!)).status).toBe(401);
      expect((await fetchBundle(next.metroSecret)).status).toBe(401);
    } finally {
      await handoff.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => metro.close(() => resolve()));
    }
  });

  it('closes open Metro connections for secrets that are revoked', async () => {
    let secretIndex = 0;
    const devices = createDeviceStore({
      now: () => 0,
      randomCode: () => 'pairing-code',
      randomSecret: () => `${'s'.repeat(31)}${secretIndex++}`,
    });
    const { runner } = fakeRunner();
    const proxyState = {
      proxies: [] as Array<{ options: MetroProxyOptions; closed: boolean }>,
      closedSecrets: [] as string[],
    };
    const handoff = await startRemoteHandoff({
      checkAddress: answers,
      devices,
      runner,
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => true,
      createProxy: fakeProxyFactory(proxyState),
      log: () => {},
      timeoutMs: 500,
    });
    expect(handoff.mode).toBe('one-link');

    const device = devices.redeem('pairing-code')!;
    devices.revoke(device.id);
    devices.createLink();
    devices.revokeAll();

    expect(proxyState.closedSecrets).toEqual([`${'s'.repeat(31)}0`, `${'s'.repeat(31)}1`]);
    await handoff.stop();
  });

  const remoteOptions = (logs: string[]) => ({
    devices: createDeviceStore(),
    swipePort: 4318,
    metroPort: 8081,
    scheme: 'swipeshop',
    probeMetro: async () => true,
    createProxy: fakeProxyFactory({ proxies: [] }),
    log: (line: string) => void logs.push(line),
  });

  it('starts the second tunnel over HTTP/2 when the first one needed it', async () => {
    const { runner, state } = fakeRunner({ connects: (args) => args.includes('http2') });
    const handoff = await startRemoteHandoff({
      ...remoteOptions([]),
      runner,
      checkAddress: answers,
      connectTimeoutMs: 5,
    });
    expect(handoff.mode).toBe('one-link');
    expect(state.starts.map((args) => args.includes('http2'))).toEqual([false, true, true]);
    await handoff.stop();
  });

  it('prints the link only after both addresses answer', async () => {
    const logs: string[] = [];
    const checked: string[] = [];
    const linksBefore: boolean[] = [];
    const handoff = await startRemoteHandoff({
      ...remoteOptions(logs),
      runner: fakeRunner().runner,
      checkAddress: async (url) => {
        checked.push(url);
        linksBefore.push(logs.join('\n').includes('hand-off link'));
        return checked.length > 2;
      },
      addressIntervalMs: 1,
    });
    expect(new Set(checked)).toEqual(
      new Set(['https://metro-tunnel.trycloudflare.com', 'https://swipe-tunnel.trycloudflare.com']),
    );
    expect(linksBefore).not.toContain(true);
    expect(logs.join('\n')).toContain('hand-off link');
    expect(logs.join('\n')).not.toContain('does not answer');
    await handoff.stop();
  });

  it('warns above the link when an address does not answer, and says when it does', async () => {
    const logs: string[] = [];
    let up = false;
    let recovered = () => {};
    const recovery = new Promise<void>((resolve) => {
      recovered = resolve;
    });
    const options = remoteOptions(logs);
    const handoff = await startRemoteHandoff({
      ...options,
      log: (line) => {
        options.log(line);
        if (line.includes('answers now')) recovered();
      },
      runner: fakeRunner().runner,
      checkAddress: async () => up,
      addressWaitMs: 5,
      addressIntervalMs: 1,
    });
    const warning = logs.indexOf(
      '[swipe] the public address does not answer yet, so the link below may not work. Swipe keeps checking and says when it does.',
    );
    expect(warning).toBeGreaterThan(-1);
    expect(logs.findIndex((line) => line.includes('hand-off link'))).toBeGreaterThan(warning);

    up = true;
    await recovery;
    expect(logs[logs.length - 1]).toBe(
      '[swipe] the public address answers now. If the link has expired, print a new one.',
    );
    await handoff.stop();
  });

  it('stops checking the address when it is stopped', async () => {
    let checks = 0;
    const handoff = await startRemoteHandoff({
      ...remoteOptions([]),
      runner: fakeRunner().runner,
      checkAddress: async () => {
        checks += 1;
        return false;
      },
      addressWaitMs: 1,
      addressIntervalMs: 1,
    });
    await handoff.stop();
    const checksWhenStopped = checks;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(checks).toBe(checksWhenStopped);
  });
});
