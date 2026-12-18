import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { createNexusPool } from './nexus';
import { createSwipeServer } from './server';

const port = Number.parseInt(process.env.SWIPE_PORT ?? '4318', 10);
const root = resolve(process.env.SWIPE_ROOT ?? process.cwd());
const poolSize = Number.parseInt(process.env.SWIPE_POOL_SIZE ?? '8', 10);
const lan = process.env.SWIPE_LAN === '1';
const tokenFile = resolve(process.env.SWIPE_TOKEN_FILE ?? '.swipe-token');

function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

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
