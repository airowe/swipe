import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Server as HttpServer } from 'node:http';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DoctorDeps } from './doctor';
import { startServer, type StartServerOptions } from './main';
import type { NexusPool } from './nexus';
import type { RunnerOptions } from './prMode';
import type { TunnelRunner } from './remote';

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

async function takenPort(host = '0.0.0.0'): Promise<number> {
  const server: Server = createServer();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  cleanup.push(() => server.close());
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const port = await takenPort('127.0.0.1');
  cleanup.pop()!();
  return port;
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

describe('startServer on a port it may not use', () => {
  it('suggests another port', async () => {
    const root = tempDir();
    const refused = Object.assign(new Error('listen EACCES: permission denied 0.0.0.0:80'), { code: 'EACCES' });
    const listen = spyOn(HttpServer.prototype, 'listen').mockImplementation(function (this: HttpServer) {
      queueMicrotask(() => this.emit('error', refused));
      return this;
    });
    cleanup.push(() => listen.mockRestore());
    expect(await start({ root, port: 80, tokenFile: join(root, '.swipe-token') })).toEqual(
      new Error(
        'Could not listen on 0.0.0.0:80: listen EACCES: permission denied 0.0.0.0:80. Pass another port with --port <n>.',
      ),
    );
  });
});

describe('startServer with a folder as the token file', () => {
  it('says so and leaves the permissions of the folder alone', async () => {
    const root = tempDir();
    const tokenFile = join(root, 'app');
    mkdirSync(tokenFile, { mode: 0o755 });
    const error = await start({ root, port: await freePort(), tokenFile });
    expect(error).toEqual(new Error(`The token file ${tokenFile} is a folder. Pass a file with --token-file <path>.`));
    expect(statSync(tokenFile).mode & 0o777).toBe(0o755);
  });
});

const idlePool: NexusPool = {
  ask: () => new Promise<string>(() => {}),
  ready: () => new Promise<void>(() => {}),
  status: () => ({ warm: 0, total: 1 }),
  close: () => {},
};

type FakeTunnel = { url: string; stops: number };

// Records every tunnel it starts. A tunnel prints its address only when urlFor returns one.
function fakeTunnelRunner(urlFor: (index: number) => string | null) {
  const tunnels: FakeTunnel[] = [];
  let checks = 0;
  let onCheck = () => {};
  let onStart = () => {};
  const runner: TunnelRunner = {
    available: async () => {
      checks += 1;
      onCheck();
      return true;
    },
    start: (args, { onLine }) => {
      const tunnel: FakeTunnel = { url: args[args.length - 1], stops: 0 };
      const publicUrl = urlFor(tunnels.length);
      tunnels.push(tunnel);
      if (publicUrl) {
        queueMicrotask(() => {
          onLine(publicUrl);
          onLine('INF Registered tunnel connection connIndex=0 protocol=quic');
        });
      }
      let exit: (code: number | null) => void = () => {};
      const exited = new Promise<number | null>((resolve) => {
        exit = resolve;
      });
      onStart();
      return {
        exited,
        stop: async () => {
          tunnel.stops += 1;
          exit(0);
        },
      };
    },
  };
  const started = (count: number) =>
    new Promise<void>((resolve) => {
      onStart = () => {
        if (tunnels.length >= count) resolve();
      };
      onStart();
    });
  const checked = (count: number) =>
    new Promise<void>((resolve) => {
      onCheck = () => {
        if (checks >= count) resolve();
      };
      onCheck();
    });
  return { runner, tunnels, started, checked };
}

async function startObserved(extra: Partial<StartServerOptions>) {
  const signals = ['SIGINT', 'SIGTERM', 'SIGUSR2'] as const;
  const before = new Map(signals.map((signal) => [signal, process.listeners(signal)]));
  cleanup.push(() => {
    for (const signal of signals) {
      for (const listener of process.listeners(signal)) {
        if (!before.get(signal)!.includes(listener)) process.removeListener(signal, listener);
      }
    }
  });
  const lines: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
  cleanup.push(() => log.mockRestore());
  const errors: string[] = [];
  let onError = () => {};
  const errorLog = spyOn(console, 'error').mockImplementation((line: string) => {
    errors.push(line);
    onError();
  });
  cleanup.push(() => errorLog.mockRestore());
  const errorPrinted = new Promise<void>((resolve) => {
    onError = resolve;
  });
  let exitWith: (code: number | string | null | undefined) => void = () => {};
  const exited = new Promise<number | string | null | undefined>((resolve) => {
    exitWith = resolve;
  });
  const exit = spyOn(process, 'exit').mockImplementation(((code) => exitWith(code)) as typeof process.exit);
  cleanup.push(() => exit.mockRestore());
  const root = tempDir();
  await startServer({
    root,
    port: 0,
    poolSize: 1,
    model: 'auto',
    lan: false,
    tokenFile: join(root, '.swipe-token'),
    terminalKeys: false,
    doctorDeps,
    pool: idlePool,
    ...extra,
  });
  return { exited, lines, errors, errorPrinted };
}

function startRemote(options: { runner: TunnelRunner; metroRunning: boolean }) {
  return startObserved({
    remote: true,
    tunnelRunner: options.runner,
    metroProbe: async () => options.metroRunning,
    checkAddress: async () => true,
  });
}

describe('startServer stopped while a remote tunnel is starting', () => {
  it.each([
    ['the Swipe tunnel', false, 1],
    ['the Metro tunnel', true, 1],
    ['the Swipe tunnel after the Metro tunnel is up', true, 2],
  ])('stops %s', async (_label, metroRunning, tunnelCount) => {
    const lastIndex = tunnelCount - 1;
    const fake = fakeTunnelRunner((index) => (index < lastIndex ? 'https://metro.trycloudflare.com' : null));
    const { exited, lines } = await startRemote({ runner: fake.runner, metroRunning });
    await fake.started(tunnelCount);
    const printedBefore = lines.length;

    process.emit('SIGINT');

    expect(await exited).toBe(0);
    expect(fake.tunnels).toHaveLength(tunnelCount);
    expect(fake.tunnels.map((tunnel) => tunnel.stops > 0)).toEqual(Array(tunnelCount).fill(true));
    expect(lines.slice(printedBefore)).toEqual([]);
  });

  it('does not start the Swipe tunnel once the Metro tunnel was stopped', async () => {
    const fake = fakeTunnelRunner(() => null);
    const { exited } = await startRemote({ runner: fake.runner, metroRunning: true });
    await fake.started(1);

    process.emit('SIGINT');

    await fake.checked(2);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(await exited).toBe(0);
    expect(fake.tunnels).toHaveLength(1);
  });
});

describe('startServer in remote mode without a terminal', () => {
  const linkIn = (line: string) => /pairing link: (\S+)/.exec(line)?.[1];

  it('says how to ask for a new pairing link and prints one on SIGUSR2', async () => {
    const fake = fakeTunnelRunner(() => 'https://swipe.trycloudflare.com');
    const { exited, lines } = await startRemote({ runner: fake.runner, metroRunning: false });
    const hint = `[swipe] for a new pairing link, run: kill -USR2 ${process.pid}`;
    while (!lines.includes(hint)) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(lines.join('\n')).not.toContain('terminal keys');

    process.emit('SIGUSR2');

    const links = lines.map(linkIn).filter((link) => link !== undefined);
    expect(links).toHaveLength(2);
    expect(links[1]).not.toBe(links[0]);
    process.emit('SIGINT');
    expect(await exited).toBe(0);
  });

  it('keeps running when SIGUSR2 arrives before the tunnel is up', async () => {
    const fake = fakeTunnelRunner(() => null);
    const { exited, lines } = await startRemote({ runner: fake.runner, metroRunning: false });
    await fake.started(1);

    process.emit('SIGUSR2');

    expect(lines[lines.length - 1]).toBe('[swipe] no pairing link: the tunnel is not running.');
    process.emit('SIGINT');
    expect(await exited).toBe(0);
  });
});

const LONGER_THAN_TEST_MS = 600_000;

async function openHalfSentRequest(port: number): Promise<void> {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => {});
  cleanup.push(() => socket.destroy());
  await new Promise<void>((resolve) => {
    socket.write('POST /redesign HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-length: 1000\r\n\r\n{', () => resolve());
  });
  await (await fetch(`http://127.0.0.1:${port}/healthz`)).text();
}

describe('startServer stopped while a request is still open', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)('closes the connection after the grace period on %s', async (signal) => {
    const port = await freePort();
    const { exited } = await startObserved({ port, shutdownGraceMs: 20 });
    await openHalfSentRequest(port);

    process.emit(signal);

    expect(await exited).toBe(0);
  });

  it('closes the connection at once on a second Ctrl-C', async () => {
    const port = await freePort();
    const { exited, errors } = await startObserved({ port, shutdownGraceMs: LONGER_THAN_TEST_MS });
    await openHalfSentRequest(port);

    process.emit('SIGINT');
    process.emit('SIGINT');

    expect(await exited).toBe(0);
    expect(errors).toEqual([]);
  });
});

describe('startServer when stopping goes wrong', () => {
  it('prints one line and exits 1', async () => {
    const pool: NexusPool = {
      ...idlePool,
      close: () => {
        throw new Error('workers would not stop');
      },
    };
    const { exited, errors } = await startObserved({ pool });

    process.emit('SIGINT');

    expect(await exited).toBe(1);
    expect(errors).toEqual(['[swipe] could not stop cleanly: workers would not stop']);
  });
});

describe('startServer when the remote start-up fails unexpectedly', () => {
  it.each([
    ['before any tunnel is up', false, 1, 0],
    ['after the Metro tunnel is up', true, 2, 1],
  ])('prints one line, stops the tunnels and keeps serving locally: %s', async (_label, metroRunning, failingCheck, tunnelCount) => {
    const fake = fakeTunnelRunner(() => 'https://metro.trycloudflare.com');
    let checks = 0;
    const runner: TunnelRunner = {
      ...fake.runner,
      available: async () => {
        checks += 1;
        if (checks === failingCheck) throw new Error('tunnel lookup broke');
        return true;
      },
    };
    const { exited, errors, errorPrinted } = await startRemote({ runner, metroRunning });

    await errorPrinted;

    expect(errors).toEqual([
      '[swipe] remote mode is off: tunnel lookup broke. The server keeps running without a tunnel; start it again to retry.',
    ]);
    expect(fake.tunnels.map((tunnel) => tunnel.stops > 0)).toEqual(Array(tunnelCount).fill(true));
    expect(process.exit).not.toHaveBeenCalled();
    process.emit('SIGINT');
    expect(await exited).toBe(0);
  });
});

describe('startServer without a chosen model', () => {
  it('uses the Claude Code model and leaves a connected Nexus alone', async () => {
    const commands: string[] = [];
    const { lines } = await startObserved({
      model: undefined,
      doctorDeps: {
        ...doctorDeps,
        run: async (cmd) => {
          commands.push(cmd);
          return { code: 0, stdout: 'Connection: on\nModel: auto\n', stderr: '' };
        },
      },
    });
    expect(lines).toContain('[swipe] model: Claude Code (haiku)');
    expect(commands).toEqual([]);
  });
});

describe('startServer and the commands it runs', () => {
  it('stops every command that is still running when the server stops', async () => {
    const calls: Array<{ cmd: string; signal: RunnerOptions['signal'] }> = [];
    const { exited } = await startObserved({
      model: undefined,
      pr: true,
      doctorDeps: {
        ...doctorDeps,
        run: async (cmd, _args, options) => {
          calls.push({ cmd, signal: options?.signal });
          return { code: 1, stdout: '', stderr: '' };
        },
      },
    });
    expect(new Set(calls.map(({ cmd }) => cmd))).toEqual(new Set(['git']));
    expect(calls.map(({ signal }) => signal?.aborted)).toEqual(calls.map(() => false));

    process.emit('SIGINT');

    expect(await exited).toBe(0);
    expect(calls.map(({ signal }) => signal?.aborted)).toEqual(calls.map(() => true));
  });
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waited 10 seconds for nothing');
    await Bun.sleep(10);
  }
}

describe('main.ts stopped before it listens', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'leaves no startup check behind on %s',
    async (signal) => {
      const root = tempDir();
      const pidFile = join(root, 'git.pid');
      writeFileSync(join(root, 'git'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec /bin/sleep 1000\n`, { mode: 0o755 });
      const child = spawn(process.execPath, [join(import.meta.dir, 'main.ts')], {
        env: { PATH: root, HOME: root, SWIPE_ROOT: root, SWIPE_PORT: String(await freePort()), SWIPE_PR: '1' },
        stdio: 'ignore',
      });
      cleanup.push(() => child.kill('SIGKILL'));
      const closed = new Promise<NodeJS.Signals | null>((resolve) => child.on('close', (_code, by) => resolve(by)));
      const readPid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0);
      await until(() => readPid() > 0);
      const pid = readPid();
      cleanup.push(() => {
        if (isRunning(pid)) process.kill(pid, 'SIGKILL');
      });

      child.kill(signal);

      expect(await closed).toBe(signal);
      await until(() => !isRunning(pid));
    },
    30_000,
  );
});

function runMainDirectly(env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(import.meta.dir, 'main.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    cleanup.push(() => child.kill('SIGKILL'));
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

describe('main.ts run directly', () => {
  it(
    'prints one line and exits 1 when it cannot start',
    async () => {
      const root = tempDir();
      const port = await takenPort('127.0.0.1');
      const result = await runMainDirectly({ PATH: root, HOME: root, SWIPE_ROOT: root, SWIPE_PORT: String(port) });
      expect(result.stderr).toBe(`Port ${port} is already in use. Stop the other server, or pass --port <n>.\n`);
      expect(result.code).toBe(1);
    },
    30_000,
  );
});
