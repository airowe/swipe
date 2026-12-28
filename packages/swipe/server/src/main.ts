import type { Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createNexusPool, type NexusPool } from './nexus';
import { createAppleModelPool } from './appleModel';
import { APPLE_MODEL, modelLabel, resolveModel } from './model';
import { createSwipeServer } from './server';
import { warmCompiler } from './warmCompiler';
import { DEFAULT_METRO_PORT, parseCliArgs } from './cliArgs';
import { preflightPullRequest, type PreflightResult, type Runner } from './prMode';
import { readPairScheme } from './pairing';
import { createDeviceStore } from './devices';
import { generateToken, writeTokenFile } from './security';
import { createMetroProxy } from './metroProxy';
import { isDirectory } from './newApp';
import { createMobbinService } from './mobbin';
import {
  createCloudflaredRunner,
  handleRemoteKey,
  probeMetro,
  runShutdown,
  type TunnelProcess,
  type TunnelRunner,
} from './remote';
import { startRemoteHandoff, type RemoteHandoff } from './remoteHandoff';
import { createAddressCheck, type AddressCheck } from './tunnelAddress';
import {
  createNodeDoctorDeps,
  formatFixLine,
  runModeChecks,
  type DoctorDeps,
} from './doctor';

export type StartServerOptions = {
  root: string;
  port: number;
  poolSize: number;
  model?: string;
  lan: boolean;
  tokenFile: string;
  figmaToken?: string;
  tokens?: string;
  pr?: boolean;
  remote?: boolean;
  pairScheme?: string;
  pool?: NexusPool;
  tunnelRunner?: TunnelRunner;
  metroPort?: number;
  deviceLabel?: string;
  mobbin?: boolean;
  askTimeoutMs?: number;
  metroProbe?: () => Promise<boolean>;
  checkAddress?: AddressCheck;
  terminalKeys?: boolean;
  shutdownGraceMs?: number;
  doctorDeps?: DoctorDeps;
};

// Long enough for a Keep that is being written; a request that stays open longer is cut off.
const DEFAULT_SHUTDOWN_GRACE_MS = 5_000;

function attachTerminalKeys(onKey: (key: string) => void): () => void {
  const stdin = process.stdin;
  if (!stdin.isTTY) return () => {};
  const wasRaw = Boolean(stdin.isRaw);
  stdin.setRawMode(true);
  stdin.resume();
  const listener = (chunk: Buffer | string) => {
    for (const character of chunk.toString('utf8')) {
      if (character === '\u0003') {
        process.kill(process.pid, 'SIGINT');
        return;
      }
      onKey(character);
    }
  };
  stdin.on('data', listener);
  return () => {
    stdin.off('data', listener);
    try {
      stdin.setRawMode(wasRaw);
    } catch {
      // stdin may already be closed
    }
    stdin.pause();
  };
}

// Prints a new pairing link for a server that has no terminal to press p in. Windows has no such signal.
const PAIRING_SIGNAL: NodeJS.Signals | null = process.platform === 'win32' ? null : 'SIGUSR2';

function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

// Holds every tunnel from the moment it is spawned, so stopping during start-up still stops it.
function trackTunnels(runner: TunnelRunner): { runner: TunnelRunner; close: () => TunnelProcess[] } {
  const tunnels: TunnelProcess[] = [];
  let closed = false;
  return {
    runner: {
      available: () => runner.available(),
      start(args, options) {
        if (closed) throw new Error('the server is stopping');
        const tunnel = runner.start(args, options);
        tunnels.push(tunnel);
        return tunnel;
      },
    },
    close() {
      closed = true;
      return tunnels;
    },
  };
}

async function listen(server: Server, port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) =>
      reject(
        new Error(
          error.code === 'EADDRINUSE'
            ? `Port ${port} is already in use. Stop the other server, or pass --port <n>.`
            : `Could not listen on ${host}:${port}: ${error.message}. Pass another port with --port <n>.`,
        ),
      );
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

function saveTokenFile(tokenFile: string, token: string): void {
  if (isDirectory(tokenFile)) {
    throw new Error(`The token file ${tokenFile} is a folder. Pass a file with --token-file <path>.`);
  }
  try {
    writeTokenFile(tokenFile, token);
  } catch (error) {
    throw new Error(`Could not write the token file ${tokenFile}: ${(error as Error).message}`);
  }
}

// Before the server listens there is nothing to close: abort the work and let the signal end the process.
async function abortOnSignal<T>(controller: AbortController, work: () => Promise<T>): Promise<T> {
  const signals = ['SIGINT', 'SIGTERM'] as const;
  const ignore = () => {
    for (const name of signals) process.off(name, stop);
  };
  const stop = (signal: NodeJS.Signals) => {
    controller.abort();
    ignore();
    process.kill(process.pid, signal);
  };
  for (const name of signals) process.on(name, stop);
  try {
    return await work();
  } finally {
    ignore();
  }
}

async function runStartChecks(
  options: StartServerOptions,
  deps: DoctorDeps,
): Promise<{ pullRequest: PreflightResult | null; model: string }> {
  const { root, lan } = options;
  const modeChecks = await runModeChecks(
    {
      root,
      version: '',
      lan,
      remote: options.remote === true,
      pr: options.pr === true,
      mobbin: options.mobbin === true,
      ...(options.metroPort !== undefined ? { metroPort: options.metroPort } : {}),
    },
    deps,
  );
  for (const check of modeChecks) {
    if (check.status === 'fail' || check.status === 'unknown') {
      console.log(formatFixLine(check));
    }
  }
  let pullRequest: PreflightResult | null = null;
  if (options.pr) {
    pullRequest = await preflightPullRequest({ root, runner: deps.run });
    if (pullRequest.ok) {
      console.log(
        `[swipe] pull request mode on: base=${pullRequest.baseBranch} branch=${pullRequest.branch}`,
      );
    } else {
      console.log(`[swipe] pull request mode is off: ${pullRequest.reason}`);
    }
  }
  const model = resolveModel(options.model);
  return { pullRequest, model };
}

export async function startServer(options: StartServerOptions): Promise<void> {
  const { root, port, poolSize, lan, tokenFile } = options;
  const commands = new AbortController();
  const deps = options.doctorDeps ?? createNodeDoctorDeps();
  const run: Runner = (cmd, args, runOptions) => deps.run(cmd, args, { ...runOptions, signal: commands.signal });
  const { pullRequest, model } = await abortOnSignal(commands, () => runStartChecks(options, { ...deps, run }));
  const needsToken = lan || options.remote === true;
  const token = needsToken ? generateToken() : undefined;
  const devices = options.remote ? createDeviceStore({ label: options.deviceLabel }) : undefined;

  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  const server = createSwipeServer({
    root,
    ask: (prompt, direction, image) => pool.ask(prompt, direction, image),
    poolStatus: () => pool.status(),
    token,
    figmaToken: options.figmaToken,
    tokensPath: options.tokens,
    ...(pullRequest?.ok ? { pullRequest: pullRequest.manager } : {}),
    ...(devices ? { devices } : {}),
    remote: options.remote === true,
    mobbin: options.mobbin ? createMobbinService() : undefined,
  });

  const tunnels = trackTunnels(options.tunnelRunner ?? createCloudflaredRunner());
  let remoteHandoff: RemoteHandoff | null = null;
  let detachKeys: (() => void) | null = null;
  const host = lan ? '0.0.0.0' : '127.0.0.1';
  await listen(server, port, host);
  if (token) {
    try {
      saveTokenFile(tokenFile, token);
    } catch (error) {
      server.close();
      throw error;
    }
  }
  const pool =
    options.pool ??
    (model === APPLE_MODEL
      ? createAppleModelPool({ log })
      : createNexusPool({ cwd: root, size: poolSize, model, log, timeoutMs: options.askTimeoutMs }));

  let shuttingDown = false;
  let stopWaiting = () => {};
  const waitedEnough = new Promise<void>((resolve) => {
    stopWaiting = resolve;
  });
  const closeServer = (done: () => void) => {
    const timer = setTimeout(stopWaiting, options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS);
    server.close(stopWaiting);
    void waitedEnough.then(() => {
      clearTimeout(timer);
      done();
    });
  };
  const exit = (code: number) => {
    commands.abort();
    process.exit(code);
  };
  const shutdown = () => {
    if (shuttingDown) {
      stopWaiting();
      return;
    }
    shuttingDown = true;
    detachKeys?.();
    detachKeys = null;
    const handoff = remoteHandoff;
    runShutdown({
      tunnels: tunnels.close(),
      closeProxy: () => handoff?.stop(),
      closePool: () => pool.close(),
      closeServer,
      exit,
    }).catch((error: Error) => {
      console.error(`[swipe] could not stop cleanly: ${error.message}`);
      exit(1);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  let printNewLink: (() => void) | null = null;
  if (options.remote && PAIRING_SIGNAL) {
    process.on(PAIRING_SIGNAL, () => {
      if (printNewLink) printNewLink();
      else console.log('[swipe] no pairing link: the tunnel is not running.');
    });
  }

  console.log(`Swipe server listening on http://${host}:${port} (root: ${root})`);
  if (lan) {
    console.log(`LAN mode: token written to ${tokenFile}`);
    for (const address of lanAddresses()) console.log(`  reachable at http://${address}:${port}`);
  }
  if (token) console.log(`[swipe] token: ${token}`);
  console.log(`[swipe] model: ${modelLabel(model)}`);
  pool.ready().then(
    () => {
      const { total } = pool.status();
      console.log(`${modelLabel(model)} ready (${total} ${total === 1 ? 'worker' : 'workers'})`);
    },
    (error: Error) => console.error(`[swipe] ${error.message}`),
  );
  warmCompiler();
  if (options.remote && token && devices) {
    const startRemote = async () => {
      const scheme = (await readPairScheme(root, options.pairScheme)) ?? 'expo-swipe';
      const metroPort = options.metroPort ?? DEFAULT_METRO_PORT;
      const handoff = await startRemoteHandoff({
        devices,
        runner: tunnels.runner,
        swipePort: port,
        metroPort,
        scheme,
        probeMetro: options.metroProbe ?? (() => probeMetro(metroPort)),
        checkAddress: options.checkAddress ?? createAddressCheck(),
        createProxy: (proxyOptions) => createMetroProxy(proxyOptions),
        log: (line) => {
          if (!shuttingDown) console.log(line);
        },
      });
      remoteHandoff = handoff;
      if (handoff.mode === 'none' || shuttingDown) return;
      printNewLink = () => handoff.printLink(devices.createLink());
      const keyHandler = (key: string) =>
        handleRemoteKey(key, {
          createLink: () => devices.createLink(),
          revoke: (id) => devices.revoke(id),
          revokeAll: () => devices.revokeAll(),
          printLink: (link) => handoff.printLink(link),
          log: (line) => console.log(line),
        });
      if (options.terminalKeys ?? Boolean(process.stdin.isTTY)) {
        console.log('[swipe] terminal keys: p = new pairing link, 1-9 = revoke device, r = revoke all');
        detachKeys = attachTerminalKeys(keyHandler);
      } else if (PAIRING_SIGNAL) {
        console.log(`[swipe] for a new pairing link, run: kill -${PAIRING_SIGNAL.slice(3)} ${process.pid}`);
      }
    };
    startRemote().catch(async (error: Error) => {
      const started = tunnels.close();
      if (!shuttingDown) {
        console.error(
          `[swipe] remote mode is off: ${error.message}. The server keeps running without a tunnel; start it again to retry.`,
        );
      }
      await Promise.allSettled(started.map((tunnel) => tunnel.stop()));
    });
  }
}

if (require.main === module) {
  const parsed = parseCliArgs([], process.env, process.cwd());
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exit(1);
  }
  startServer({ ...parsed.options, figmaToken: process.env.FIGMA_TOKEN?.trim() || undefined }).catch(
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
