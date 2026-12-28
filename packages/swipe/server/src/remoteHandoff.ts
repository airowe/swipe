import type { DeviceLink, DeviceStore } from './devices';
import { installAdvice } from './installAdvice';
import type { MetroBootstrap, MetroProxy, MetroProxyOptions } from './metroProxy';
import {
  formatOneLinkStartup,
  formatRemoteStartup,
  startRemoteTunnel,
  type TunnelProcess,
  type TunnelRunner,
} from './remote';

export type RemoteHandoffOptions = {
  devices: DeviceStore;
  runner: TunnelRunner;
  swipePort: number;
  metroPort: number;
  scheme: string;
  probeMetro: () => Promise<boolean>;
  createProxy: (options: MetroProxyOptions) => MetroProxy;
  log: (line: string) => void;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
  platform?: NodeJS.Platform;
};

export type RemoteHandoff = {
  mode: 'one-link' | 'pairing-link' | 'none';
  tunnels: TunnelProcess[];
  proxy: MetroProxy | null;
  metroUrl: string | null;
  printLink: (link: DeviceLink) => void;
  stop: () => Promise<void>;
};

export async function startRemoteHandoff(options: RemoteHandoffOptions): Promise<RemoteHandoff> {
  const { devices, runner, log, metroPort } = options;
  const tunnels: TunnelProcess[] = [];
  let proxy: MetroProxy | null = null;
  let detachRevocation: (() => void) | null = null;
  let metroTunnelUrl: string | null = null;
  let swipeUrl: string | null = null;
  let mode: RemoteHandoff['mode'] = 'none';

  const printPairingLink = (link: DeviceLink) => {
    log(formatRemoteStartup({ url: swipeUrl ?? '', scheme: options.scheme, code: link.code }));
  };

  const printLink = (link: DeviceLink) => {
    if (metroTunnelUrl && swipeUrl) {
      log(
        formatOneLinkStartup({
          serverUrl: swipeUrl,
          metroUrl: `${metroTunnelUrl}/m/${link.metroSecret}/`,
          scheme: options.scheme,
          code: link.code,
        }),
      );
      return;
    }
    if (swipeUrl) printPairingLink(link);
  };

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    for (const tunnel of tunnels) {
      try {
        await tunnel.stop();
      } catch {
        // keep stopping
      }
    }
    tunnels.length = 0;
    detachRevocation?.();
    detachRevocation = null;
    if (proxy) {
      await proxy.close().catch(() => {});
      proxy = null;
    }
  };

  const startTunnel = (port: number) =>
    startRemoteTunnel({
      port,
      runner,
      log,
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.retryDelaysMs !== undefined ? { retryDelaysMs: options.retryDelaysMs } : {}),
    });
  const missingTool = `cloudflared is not installed. ${installAdvice('cloudflared', options.platform)} and start again.`;

  const metroRunning = await options.probeMetro();
  if (!metroRunning) {
    log(
      `[swipe] Metro is not running on 127.0.0.1:${metroPort}; continuing with the Swipe server only. Start Metro with 'npx expo start' and run again for the one-link hand-off.`,
    );
  } else {
    const bootstrapFor = (secret: string): MetroBootstrap | null => {
      const owner = devices.secretForMetro(secret);
      if (!owner) return null;
      if (owner.kind === 'link') return { serverUrl: swipeUrl ?? '', code: owner.code };
      return { serverUrl: swipeUrl ?? '' };
    };
    proxy = options.createProxy({
      metroPort,
      publicHost: () => {
        if (!metroTunnelUrl) return null;
        try {
          return new URL(metroTunnelUrl).host;
        } catch {
          return null;
        }
      },
      authorize: (secret) => devices.secretForMetro(secret) !== null,
      bootstrapFor,
      trustProxy: true,
      log: (line) => log(line),
    });
    await proxy.listen();
    detachRevocation = devices.onSecretRevoked((secret) => proxy?.closeSecret(secret));
    const started = await startTunnel(proxy.port());
    if (!started.ok) {
      log(
        started.reason === 'missing-tool'
          ? `[swipe] Metro tunnel is off: ${missingTool}`
          : `[swipe] Metro tunnel is off: could not start the cloudflared tunnel (${started.reason}).`,
      );
      await proxy.close().catch(() => {});
      proxy = null;
      detachRevocation?.();
      detachRevocation = null;
    } else {
      metroTunnelUrl = started.url;
      tunnels.push({ stop: started.stop, exited: Promise.resolve(null) });
    }
  }

  const swipeTunnel = await startTunnel(options.swipePort);
  if (!swipeTunnel.ok) {
    await stop();
    if (swipeTunnel.reason === 'missing-tool') {
      log(`[swipe] remote mode is off: ${missingTool}`);
    } else {
      log(`[swipe] remote mode is off: could not start the cloudflared tunnel (${swipeTunnel.reason}).`);
    }
    return { mode: 'none', tunnels: [], proxy: null, metroUrl: null, printLink, stop };
  }
  swipeUrl = swipeTunnel.url;
  tunnels.push({ stop: swipeTunnel.stop, exited: Promise.resolve(null) });
  mode = metroTunnelUrl ? 'one-link' : 'pairing-link';
  const link = devices.createLink();
  printLink(link);

  return {
    mode,
    tunnels,
    proxy,
    metroUrl: metroTunnelUrl ? `${metroTunnelUrl}/m/${link.metroSecret}/` : null,
    printLink,
    stop,
  };
}
