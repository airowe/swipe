import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DoctorDeps } from './doctor';
import { startServer } from './main';

const doctorDeps: DoctorDeps = {
  readFile: () => null,
  exists: () => false,
  listDir: () => null,
  isExecutable: () => false,
  env: {},
  run: async () => ({ code: 127, stdout: '', stderr: '' }),
  probeMetro: async () => 'closed',
  resolveModule: () => null,
};

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-main-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function takenPort(): Promise<number> {
  const server: Server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  cleanup.push(() => server.close());
  return (server.address() as AddressInfo).port;
}

function start(options: { port: number; tokenFile: string; root: string }): Promise<unknown> {
  return startServer({ ...options, poolSize: 1, model: 'apple', lan: true, doctorDeps }).then(
    () => null,
    (error: unknown) => error,
  );
}

describe('startServer when it cannot start', () => {
  it('says which port is taken and leaves the token of the server that holds it alone', async () => {
    const root = tempDir();
    const tokenFile = join(root, '.swipe-token');
    writeFileSync(tokenFile, 'token-of-the-running-server\n');
    const port = await takenPort();
    expect(await start({ root, port, tokenFile })).toEqual(
      new Error(`Port ${port} is already in use. Stop the other server, or pass --port <n>.`),
    );
    expect(readFileSync(tokenFile, 'utf8')).toBe('token-of-the-running-server\n');
  });

  it('names the token file it cannot write and stops listening', async () => {
    const root = tempDir();
    const tokenFile = join(root, 'missing', 'token');
    const port = await takenPort();
    cleanup.pop()!();
    const error = await start({ root, port, tokenFile });
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toStartWith(`Could not write the token file ${tokenFile}: ENOENT`);
    const reused = createServer();
    await new Promise<void>((resolve, reject) => reused.once('error', reject).listen(port, '0.0.0.0', resolve));
    reused.close();
  });
});
