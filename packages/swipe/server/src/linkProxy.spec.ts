import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { startGuardedProxy, type Dial, type GuardedProxy, type TargetDecision } from './linkProxy';

// Real sockets can take longer than Bun's 5 s default on a loaded machine.
setDefaultTimeout(60_000);

const PUBLIC_ADDRESS = '93.184.216.34';
const HTTPS_PORT = 443;
const HTTP_PORT = 80;
const READ_TIMEOUT_MS = 30_000;

const DECISIONS: Record<string, TargetDecision> = {
  'public.example.test': { kind: 'allow', address: PUBLIC_ADDRESS },
  'router.example.test': { kind: 'block' },
  '127.0.0.1': { kind: 'block' },
  '::1': { kind: 'block' },
  'missing.example.test': { kind: 'fail', message: 'getaddrinfo ENOTFOUND' },
};

type Upstream = { server: Server; port: number; received: () => string };

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

async function startEchoUpstream(): Promise<Upstream> {
  let received = '';
  const server = createServer((socket) => {
    socket.on('data', (chunk: Buffer) => {
      received += chunk.toString('utf8');
      socket.write(chunk);
    });
  });
  return { server, port: await listen(server), received: () => received };
}

async function startHttpUpstream(body: string): Promise<Upstream> {
  let received = '';
  const server = createServer((socket) => {
    socket.on('data', (chunk: Buffer) => {
      received += chunk.toString('utf8');
      if (received.includes('\r\n\r\n')) {
        socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
      }
    });
  });
  return { server, port: await listen(server), received: () => received };
}

function recordingDial(upstreamPort: number) {
  const calls: string[] = [];
  const dial: Dial = (address, port) => {
    calls.push(`${address}:${port}`);
    return connect(upstreamPort, '127.0.0.1');
  };
  return { dial, calls };
}

type Client = { socket: Socket; readUntil: (text: string) => Promise<string>; readAll: () => Promise<string> };

async function openClient(port: number): Promise<Client> {
  const socket = connect(port, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  let buffer = '';
  let ended = false;
  const waiters: Array<() => void> = [];
  const notify = () => waiters.splice(0).forEach((wake) => wake());
  socket.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    notify();
  });
  socket.on('close', () => {
    ended = true;
    notify();
  });
  socket.on('error', () => {});
  const waitFor = (done: () => boolean) =>
    new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out; got ${JSON.stringify(buffer)}`)), READ_TIMEOUT_MS);
      const check = () => {
        if (done()) {
          clearTimeout(timer);
          resolve(buffer);
        } else {
          waiters.push(check);
        }
      };
      check();
    });
  return {
    socket,
    readUntil: (text) => waitFor(() => buffer.includes(text)),
    readAll: () => waitFor(() => ended),
  };
}

describe('startGuardedProxy', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  async function setup(upstream: Upstream): Promise<{ proxy: GuardedProxy; dialed: string[] }> {
    cleanups.push(() => new Promise<void>((resolve) => upstream.server.close(() => resolve())));
    const { dial, calls } = recordingDial(upstream.port);
    const proxy = await startGuardedProxy({
      resolveTarget: async (host) => DECISIONS[host] ?? { kind: 'fail', message: `unknown host ${host}` },
      dial,
    });
    cleanups.push(() => proxy.close());
    return { proxy, dialed: calls };
  }

  it('tunnels CONNECT to the validated address of an allowed host', async () => {
    const upstream = await startEchoUpstream();
    const { proxy, dialed } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write(`CONNECT public.example.test:${HTTPS_PORT} HTTP/1.1\r\nHost: public.example.test:${HTTPS_PORT}\r\n\r\n`);
    const head = await client.readUntil('\r\n\r\n');
    expect(head.startsWith('HTTP/1.1 200')).toBe(true);
    client.socket.write('ping');
    const echoed = await client.readUntil('ping');
    expect(echoed.endsWith('ping')).toBe(true);
    expect(dialed).toEqual([`${PUBLIC_ADDRESS}:${HTTPS_PORT}`]);
    expect(proxy.blocked()).toEqual([]);
    client.socket.destroy();
  });

  it.each([
    ['a blocked hostname', 'router.example.test:443'],
    ['a private IPv6 literal', '[::1]:443'],
  ])('refuses CONNECT to %s without dialing', async (_label, target) => {
    const upstream = await startEchoUpstream();
    const { proxy, dialed } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    const response = await client.readAll();
    expect(response.startsWith('HTTP/1.1 403')).toBe(true);
    expect(dialed).toEqual([]);
    expect(proxy.blocked()).toHaveLength(1);
  });

  it('forwards an absolute-form HTTP request in origin form with the connection closed', async () => {
    const body = 'hello';
    const upstream = await startHttpUpstream(body);
    const { proxy, dialed } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write(
      'GET http://public.example.test/path?q=1 HTTP/1.1\r\nHost: public.example.test\r\nProxy-Connection: keep-alive\r\nConnection: keep-alive\r\nAccept: */*\r\n\r\n',
    );
    const response = await client.readAll();
    expect(response.startsWith('HTTP/1.1 200')).toBe(true);
    expect(response.endsWith(body)).toBe(true);
    expect(dialed).toEqual([`${PUBLIC_ADDRESS}:${HTTP_PORT}`]);
    const forwarded = upstream.received().toLowerCase();
    expect(forwarded.startsWith('get /path?q=1 http/1.1\r\n')).toBe(true);
    expect(forwarded).toContain('\r\nhost: public.example.test\r\n');
    expect(forwarded).toContain('\r\naccept: */*\r\n');
    expect(forwarded).toContain('\r\nconnection: close\r\n');
    expect(forwarded).not.toContain('proxy-connection');
    expect(forwarded).not.toContain('keep-alive');
  });

  it.each([
    ['a blocked hostname', 'http://router.example.test/'],
    ['a loopback literal', 'http://127.0.0.1:4318/health'],
  ])('refuses an HTTP request to %s without dialing', async (_label, target) => {
    const upstream = await startHttpUpstream('secret');
    const { proxy, dialed } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write(`GET ${target} HTTP/1.1\r\nHost: ${new URL(target).host}\r\n\r\n`);
    const response = await client.readAll();
    expect(response.startsWith('HTTP/1.1 403')).toBe(true);
    expect(response).not.toContain('secret');
    expect(dialed).toEqual([]);
    expect(proxy.blocked()).toEqual([new URL(target).hostname]);
  });

  it.each([
    ['an origin-form request', 'GET /relative HTTP/1.1'],
    ['a non-http scheme', 'GET ftp://public.example.test/ HTTP/1.1'],
  ])('rejects %s as a bad request', async (_label, requestLine) => {
    const upstream = await startHttpUpstream('ok');
    const { proxy, dialed } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write(`${requestLine}\r\nHost: public.example.test\r\n\r\n`);
    const response = await client.readAll();
    expect(response.startsWith('HTTP/1.1 400')).toBe(true);
    expect(dialed).toEqual([]);
  });

  it('answers 502 when the host cannot be resolved, without counting it as blocked', async () => {
    const upstream = await startEchoUpstream();
    const { proxy, dialed } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write('CONNECT missing.example.test:443 HTTP/1.1\r\nHost: missing.example.test:443\r\n\r\n');
    const response = await client.readAll();
    expect(response.startsWith('HTTP/1.1 502')).toBe(true);
    expect(dialed).toEqual([]);
    expect(proxy.blocked()).toEqual([]);
  });

  it('does not dial a host whose client left, or whose proxy closed, during the check', async () => {
    const upstream = await startEchoUpstream();
    cleanups.push(() => new Promise<void>((resolve) => upstream.server.close(() => resolve())));
    const { dial, calls } = recordingDial(upstream.port);
    let allow: () => void = () => {};
    let checking: () => void = () => {};
    const checkStarted = new Promise<void>((resolve) => (checking = resolve));
    const proxy = await startGuardedProxy({
      resolveTarget: () => {
        checking();
        return new Promise((resolve) => (allow = () => resolve({ kind: 'allow', address: '93.184.216.34' })));
      },
      dial: (address, port) => {
        const socket = dial(address, port);
        cleanups.push(() => void socket.destroy());
        return socket;
      },
    });
    const client = await openClient(proxy.port);
    client.socket.write(`CONNECT public.example.test:${HTTPS_PORT} HTTP/1.1\r\n\r\n`);
    await checkStarted;
    await proxy.close();
    allow();
    await Bun.sleep(20);
    expect(calls).toEqual([]);
  });

  it('close() ends open tunnels', async () => {
    const upstream = await startEchoUpstream();
    const { proxy } = await setup(upstream);
    const client = await openClient(proxy.port);
    client.socket.write(`CONNECT public.example.test:${HTTPS_PORT} HTTP/1.1\r\n\r\n`);
    await client.readUntil('\r\n\r\n');
    await proxy.close();
    await client.readAll();
    expect(client.socket.destroyed).toBe(true);
  });
});
