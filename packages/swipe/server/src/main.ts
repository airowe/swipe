import { writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createNexusPool } from './nexus';
import { createSwipeServer } from './server';
import { parseCliArgs } from './cliArgs';
import { preflightPullRequest, type Runner } from './prMode';
import { createPairingStore, readPairScheme } from './pairing';
import { generateToken } from './security';
import {
  createCloudflaredRunner,
  formatRemoteStartup,
  runShutdown,
  startRemoteTunnel,
  type TunnelProcess,
  type TunnelRunner,
} from './remote';

export type StartServerOptions = {
  root: string;
  port: number;
  poolSize: number;
  lan: boolean;
  tokenFile: string;
  figmaToken?: string;
  tokens?: string;
  pr?: boolean;
  prRunner?: Runner;
  remote?: boolean;
  pairScheme?: string;
  tunnelRunner?: TunnelRunner;
  tunnelTimeoutMs?: number;
};

function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

export async function startServer(options: StartServerOptions): Promise<void> {
  const { root, port, poolSize, lan, tokenFile } = options;
  let pullRequest: Awaited<ReturnType<typeof preflightPullRequest>> | null = null;
  if (options.pr) {
    pullRequest = await preflightPullRequest({ root, runner: options.prRunner });
    if (pullRequest.ok) {
      console.log(
        `[swipe] pull request mode on: base=${pullRequest.baseBranch} branch=${pullRequest.branch}`,
      );
    } else {
      console.log(`[swipe] pull request mode is off: ${pullRequest.reason}`);
    }
  }
  const needsToken = lan || options.remote === true;
  const token = needsToken ? generateToken() : undefined;
  if (token) writeFileSync(tokenFile, `${token}\n`, 'utf8');
  const pairing = options.remote ? createPairingStore() : undefined;
  const pairingCode = pairing ? pairing.createCode() : undefined;

  const pool = createNexusPool({
    cwd: root,
    size: poolSize,
    log: (line) => console.log(`${new Date().toISOString()} ${line}`),
  });
  const server = createSwipeServer({
    root,
    ask: (prompt, direction, image) => pool.ask(prompt, direction, image),
    poolStatus: () => pool.status(),
    token,
    figmaToken: options.figmaToken,
    tokensPath: options.tokens,
    ...(pullRequest?.ok ? { pullRequest: pullRequest.manager } : {}),
    ...(pairing ? { pairing } : {}),
  });

  let tunnel: TunnelProcess | null = null;
  const host = lan ? '0.0.0.0' : '127.0.0.1';
  server.listen(port, host, () => {
    console.log(`Swipe server listening on http://${host}:${port} (root: ${root})`);
    if (lan) {
      console.log(`LAN mode: token written to ${tokenFile}`);
      for (const address of lanAddresses()) console.log(`  reachable at http://${address}:${port}`);
    }
    if (token) console.log(`[swipe] token: ${token}`);
    void pool.ready().then(() => console.log(`Nexus pool ready (${poolSize} workers)`));
    if (options.remote && token && pairingCode) {
      void (async () => {
        const started = await startRemoteTunnel({
          port,
          runner: options.tunnelRunner ?? createCloudflaredRunner(),
          ...(options.tunnelTimeoutMs !== undefined ? { timeoutMs: options.tunnelTimeoutMs } : {}),
        });
        if (!started.ok) {
          if (started.reason === 'missing-tool') {
            console.log(
              "[swipe] remote mode is off: cloudflared is not installed. Install it with 'brew install cloudflared' and start again.",
            );
          } else {
            console.log(`[swipe] remote mode is off: could not start the cloudflared tunnel (${started.reason}).`);
          }
          return;
        }
        tunnel = { stop: started.stop, exited: Promise.resolve(null) };
        const scheme = (await readPairScheme(root, options.pairScheme)) ?? 'expo-swipe';
        console.log(formatRemoteStartup({ url: started.url, scheme, code: pairingCode }));
      })();
    }
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void runShutdown({
      tunnel,
      closePool: () => pool.close(),
      closeServer: (done) => server.close(done),
      exit: (code) => process.exit(code),
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  const parsed = parseCliArgs([], process.env, process.cwd());
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exit(1);
  }
  void startServer({ ...parsed.options, figmaToken: process.env.FIGMA_TOKEN?.trim() || undefined });
}
