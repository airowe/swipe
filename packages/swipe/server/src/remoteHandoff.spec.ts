import { describe, expect, it } from 'bun:test';
import { createDeviceStore } from './devices';
import { buildOneLink } from './pairing';
import { formatOneLinkStartup, handleRemoteKey, probeMetro } from './remote';
import { startRemoteHandoff } from './remoteHandoff';
import type { TunnelProcess, TunnelRunner } from './remote';
import type { MetroProxy, MetroProxyOptions } from './metroProxy';
import { createServer } from 'node:net';

function fakeRunner(options: { failPort?: number; missing?: boolean } = {}) {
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
    devices.redeem(devices.createLink().code);
    devices.redeem(devices.createLink().code);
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
    expect(devices.list().map((d) => d.id)).toEqual([2]);
    expect(handleRemoteKey('9', ctx)).toBe(true);
    expect(logs[logs.length - 1]).toBe('[swipe] no device 9');
    expect(handleRemoteKey('r', ctx)).toBe(true);
    expect(logs[logs.length - 1]).toBe('[swipe] revoked all devices (1)');
    expect(devices.list()).toEqual([]);
    expect(handleRemoteKey('x', ctx)).toBe(false);
  });
});

describe('probeMetro', () => {
  it('detects a listening Metro port and a closed one', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    expect(await probeMetro(port, '127.0.0.1', 500)).toBe(true);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(await probeMetro(port, '127.0.0.1', 200)).toBe(false);
  });
});

describe('startRemoteHandoff', () => {
  it('starts a proxy, a Metro tunnel and a Swipe tunnel and prints one link', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const { runner, state } = fakeRunner();
    const proxyState = { proxies: [] as Array<{ options: MetroProxyOptions; closed: boolean }> };
    const logs: string[] = [];
    const handoff = await startRemoteHandoff({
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

  it('continues with the Swipe server only when the Metro tunnel fails', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const { runner, state } = fakeRunner({ failPort: 9123 });
    const proxyState = { proxies: [] as Array<{ options: MetroProxyOptions; closed: boolean }> };
    const logs: string[] = [];
    const handoff = await startRemoteHandoff({
      devices,
      runner,
      swipePort: 4318,
      metroPort: 8081,
      scheme: 'swipeshop',
      probeMetro: async () => true,
      createProxy: fakeProxyFactory(proxyState),
      log: (line) => logs.push(line),
      timeoutMs: 200,
    });
    expect(handoff.mode).toBe('pairing-link');
    expect(handoff.metroUrl).toBeNull();
    expect(proxyState.proxies[0].closed).toBe(true);
    expect(logs.join('\n')).toContain('[swipe] Metro tunnel is off');
    await handoff.stop();
    expect(state.stops).toBe(2);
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
});
