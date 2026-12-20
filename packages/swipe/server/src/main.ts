import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createNexusPool } from './nexus';
import { createSwipeServer } from './server';
import { parseCliArgs } from './cliArgs';

export type StartServerOptions = {
  root: string;
  port: number;
  poolSize: number;
  lan: boolean;
  tokenFile: string;
  figmaToken?: string;
  tokens?: string;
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

export function startServer(options: StartServerOptions): void {
  const { root, port, poolSize, lan, tokenFile } = options;
  const token = lan ? randomBytes(24).toString('hex') : undefined;
  if (token) writeFileSync(tokenFile, `${token}\n`, 'utf8');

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
  });

  const host = lan ? '0.0.0.0' : '127.0.0.1';
  server.listen(port, host, () => {
    console.log(`Swipe server listening on http://${host}:${port} (root: ${root})`);
    if (lan) {
      console.log(`LAN mode: token written to ${tokenFile}`);
      for (const address of lanAddresses()) console.log(`  reachable at http://${address}:${port}`);
    }
    void pool.ready().then(() => console.log(`Nexus pool ready (${poolSize} workers)`));
  });

  const shutdown = () => {
    pool.close();
    server.close(() => process.exit(0));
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
  startServer({ ...parsed.options, figmaToken: process.env.FIGMA_TOKEN?.trim() || undefined });
}
