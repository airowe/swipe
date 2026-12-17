import { resolve } from 'node:path';
import { createNexusPool } from './nexus';
import { createSwipeServer } from './server';

const port = Number.parseInt(process.env.SWIPE_PORT ?? '4318', 10);
const root = resolve(process.env.SWIPE_ROOT ?? process.cwd());
const poolSize = Number.parseInt(process.env.SWIPE_POOL_SIZE ?? '8', 10);

const pool = createNexusPool({ cwd: root, size: poolSize });
const server = createSwipeServer({
  root,
  ask: (prompt, direction) => pool.ask(prompt, direction),
  poolStatus: () => pool.status(),
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Swipe server listening on http://127.0.0.1:${port} (root: ${root})`);
  void pool.ready().then(() => console.log(`Nexus pool ready (${poolSize} workers)`));
});

const shutdown = () => {
  pool.close();
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
