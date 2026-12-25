import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { createMetroProxy, transformBundle, transformMultipartBundle } from './metroProxy';
import { RateLimiter } from './security';

// Real sockets can take longer than Bun's 5 s default on a loaded machine.
setDefaultTimeout(60_000);

const SOCKET_TIMEOUT_MS = 30_000;

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

type MetroHit = { method: string; url: string; headers: Record<string, string | string[] | undefined> };

function fakeMetro() {
  const hits: MetroHit[] = [];
  const upgrades: string[] = [];
  const sockets = new Set<import('node:stream').Duplex>();
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    hits.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/' || path === '/manifest') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ launchAsset: { url: 'index.bundle?platform=ios' } }));
      return;
    }
    if (path === '/index.bundle') {
      const bundle =
        'var a = scriptURL.match(/^https?:\\/\\/.*?\\//);\nvar b = other.match(/^https?:\\/\\/.*?\\//);\n__d(function(){});\n';
      if (String(req.headers.accept ?? '').includes('multipart/mixed')) {
        const boundary = 'abc123';
        const body = `If you are seeing this, your client does not support multipart response\r\n--${boundary}\r\nContent-Type: application/javascript; charset=UTF-8\r\nContent-Length: ${Buffer.byteLength(bundle)}\r\n\r\n${bundle}\r\n--${boundary}--\r\n`;
        res.writeHead(200, { 'content-type': `multipart/mixed; boundary="${boundary}"` });
        res.end(body);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/javascript' });
      res.end(bundle);
      return;
    }
    if (path === '/assets/logo.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from([1, 2, 3, 4]));
      return;
    }
    if (path === '/swipe-token') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('super-secret-token');
      return;
    }
    if (path === '/echo') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ url: req.url, headers: req.headers }));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('missing');
  });
  server.on('upgrade', (req, socket) => {
    upgrades.push(req.url ?? '');
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
    );
    socket.on('data', (chunk) => socket.write(Buffer.concat([Buffer.from('echo:'), chunk])));
  });
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  );
  return { server, hits, upgrades };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

const SECRET = 's'.repeat(32);
const PREFIX = `/m/${SECRET}`;

async function startProxy(
  metroPort: number,
  options: {
    authorize?: (secret: string) => boolean;
    bootstrap?: { serverUrl: string; code?: string } | null;
    publicHost?: () => string;
    maxRequestBytes?: number;
    limiter?: RateLimiter;
    trustProxy?: boolean;
  } = {},
) {
  const logs: string[] = [];
  const proxy = createMetroProxy({
    metroPort,
    trustProxy: options.trustProxy ?? true,
    publicHost: options.publicHost ?? (() => 'abc-def.trycloudflare.com'),
    authorize: options.authorize ?? ((secret) => secret === SECRET),
    bootstrapFor: (secret) =>
      secret === SECRET
        ? options.bootstrap === undefined
          ? { serverUrl: 'https://swipe.trycloudflare.com', code: 'one-time-code' }
          : options.bootstrap
        : null,
    ...(options.limiter ? { authLimiter: options.limiter } : {}),
    ...(options.maxRequestBytes ? { maxRequestBytes: options.maxRequestBytes } : {}),
    log: (line) => logs.push(line),
  });
  cleanup.push(() => proxy.close());
  await proxy.listen();
  return { proxy, port: proxy.port(), logs };
}

function upgrade(port: number, path: string, extraHeaders = '') {
  return new Promise<{ status: string; data: string }>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: abc-def.trycloudflare.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${extraHeaders}\r\n`,
      );
    });
    let buffer = '';
    let sent = false;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('upgrade timeout'));
    }, SOCKET_TIMEOUT_MS);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!sent && buffer.includes('\r\n\r\n')) {
        sent = true;
        const [head, rest] = buffer.split('\r\n\r\n');
        const status = head.split('\r\n')[0];
        if (!status.includes('101')) {
          clearTimeout(timer);
          socket.destroy();
          resolve({ status, data: rest ?? '' });
          return;
        }
        socket.write('ping');
      }
      if (sent && buffer.includes('echo:ping')) {
        clearTimeout(timer);
        socket.destroy();
        const [head, rest] = buffer.split('\r\n\r\n');
        resolve({ status: head.split('\r\n')[0], data: rest ?? '' });
      }
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function openHotSocket(port: number): Promise<{ closed: Promise<void> }> {
  const socket = connect(port, '127.0.0.1');
  const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
  await new Promise<void>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(
        `GET ${PREFIX}/hot HTTP/1.1\r\nHost: abc-def.trycloudflare.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    socket.once('data', () => resolve());
  });
  cleanup.push(() => void socket.destroy());
  return { closed };
}

describe('transformBundle', () => {
  it('injects the pairing bootstrap and websocket patch and keeps asset URLs under the prefix', () => {
    const source =
      'var a = scriptURL.match(/^https?:\\/\\/.*?\\//);\n__d(function(){});\n';
    const output = transformBundle(source, {
      prefix: PREFIX,
      bootstrap: { serverUrl: 'https://swipe.trycloudflare.com', code: 'code-1' },
    });
    expect(output).toContain('g.__SWIPE_PAIRING__={"serverUrl":"https://swipe.trycloudflare.com","code":"code-1"}');
    expect(output).not.toContain('scriptURL.match(/^https?:\\/\\/.*?\\//)');
    expect(output).toContain('scriptURL.match(/^https?:\\/\\/[^/]+\\/(?:m\\/[A-Za-z0-9_-]+\\/)?/)');
    expect(output).toContain('__SWIPE_METRO_PREFIX__');
    expect(output).toContain('g.WebSocket=S');
  });
});

describe('transformMultipartBundle', () => {
  it('transforms the JavaScript part and updates its content length', () => {
    const boundary = 'abc123';
    const js = 'var a = scriptURL.match(/^https?:\\/\\/.*?\\//);\n';
    const body = `lead\r\n--${boundary}\r\nContent-Type: application/javascript; charset=UTF-8\r\nContent-Length: ${Buffer.byteLength(js)}\r\n\r\n${js}\r\n--${boundary}--\r\n`;
    const output = transformMultipartBundle(body, boundary, {
      prefix: PREFIX,
      bootstrap: { serverUrl: 'https://swipe.trycloudflare.com', code: 'c' },
    });
    expect(output).toContain('g.__SWIPE_PAIRING__={"serverUrl":"https://swipe.trycloudflare.com","code":"c"}');
    expect(output).not.toContain('scriptURL.match(/^https?:\\/\\/.*?\\//)');
    expect(output).toContain('g.WebSocket=S');
    const match = /Content-Length: (\d+)/.exec(output);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThan(Buffer.byteLength(js));
    expect(output.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
  });
});

describe('Metro proxy', () => {
  it('forwards authenticated HTTP requests with loopback Host and a Forwarded header', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort);
    const manifest = await fetch(`http://127.0.0.1:${port}${PREFIX}/`);
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toEqual({ launchAsset: { url: 'index.bundle?platform=ios' } });
    const hit = metro.hits[0];
    expect(hit.url).toBe('/');
    expect(hit.headers.host).toBe(`127.0.0.1:${metroPort}`);
    expect(hit.headers.forwarded).toBe('host=abc-def.trycloudflare.com;proto=https');
    expect(hit.headers['x-forwarded-proto']).toBe('https');
    expect(hit.headers['x-forwarded-host']).toBe('abc-def.trycloudflare.com');

    const asset = await fetch(`http://127.0.0.1:${port}${PREFIX}/assets/logo.png`);
    expect(asset.status).toBe(200);
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));

    const echo = await fetch(`http://127.0.0.1:${port}${PREFIX}/echo?x=1`);
    expect(echo.status).toBe(200);
    const body = (await echo.json()) as { url: string };
    expect(body.url).toBe('/echo?x=1');
  });

  it('injects the pairing bootstrap and URL fixes into the served bundle', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, {
      bootstrap: { serverUrl: 'https://swipe.trycloudflare.com', code: 'one-time' },
    });
    const response = await fetch(`http://127.0.0.1:${port}${PREFIX}/index.bundle?platform=ios`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('g.__SWIPE_PAIRING__');
    expect(text).toContain('"code":"one-time"');
    expect(text).toContain('g.WebSocket=S');
    expect(text).not.toContain('scriptURL.match(/^https?:\\/\\/.*?\\//)');
    expect(Number(response.headers.get('content-length'))).toBe(Buffer.byteLength(text));
  });

  it('transforms a multipart/mixed bundle response for the dev launcher', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, {
      bootstrap: { serverUrl: 'https://swipe.trycloudflare.com', code: 'one-time' },
    });
    const response = await fetch(`http://127.0.0.1:${port}${PREFIX}/index.bundle?platform=ios`, {
      headers: { accept: 'multipart/mixed' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('multipart/mixed');
    const text = await response.text();
    expect(text).toContain('g.__SWIPE_PAIRING__={"serverUrl":"https://swipe.trycloudflare.com","code":"one-time"}');
    expect(text).toContain('g.WebSocket=S');
    expect(text).not.toContain('scriptURL.match(/^https?:\\/\\/.*?\\//)');
  });

  it('rejects unauthenticated requests on every path and never calls Metro', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, { limiter: new RateLimiter({ maxFailures: 100 }) });
    for (const path of [
      '/',
      '/index.bundle',
      '/healthz',
      '/assets/logo.png',
      `/m/${'w'.repeat(32)}/`,
      `/m/${'w'.repeat(32)}/index.bundle`,
      '/m/short/',
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'unauthorized' });
    }
    expect(metro.hits).toHaveLength(0);
  });

  it('locks out an address after repeated failed credential attempts', async () => {
    const metro = fakeMetroSafe();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, { limiter: new RateLimiter({ maxFailures: 2 }) });
    const wrong = `/m/${'w'.repeat(32)}/`;
    expect((await fetch(`http://127.0.0.1:${port}${wrong}`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${port}${wrong}`)).status).toBe(401);
    const locked = await fetch(`http://127.0.0.1:${port}${PREFIX}/`);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeWithin(1, 61);
    const other = await fetch(`http://127.0.0.1:${port}${PREFIX}/`, {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(other.status).toBe(200);
  });

  it('ignores a client-supplied CF-Connecting-IP when the proxy does not trust the peer', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, {
      limiter: new RateLimiter({ maxFailures: 2 }),
      trustProxy: false,
    });
    const wrong = `/m/${'w'.repeat(32)}/`;
    expect(
      (await fetch(`http://127.0.0.1:${port}${wrong}`, { headers: { 'cf-connecting-ip': '198.51.100.1' } }))
        .status,
    ).toBe(401);
    expect(
      (await fetch(`http://127.0.0.1:${port}${wrong}`, { headers: { 'cf-connecting-ip': '198.51.100.2' } }))
        .status,
    ).toBe(401);
    const locked = await fetch(`http://127.0.0.1:${port}${PREFIX}/`, {
      headers: { 'cf-connecting-ip': '198.51.100.3' },
    });
    expect(locked.status).toBe(429);
  });

  it('keeps dev-client root probes from locking out the credentialed path', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, { limiter: new RateLimiter({ maxFailures: 2 }) });
    for (let i = 0; i < 5; i += 1) {
      expect((await fetch(`http://127.0.0.1:${port}/message`)).status).toBe(401);
    }
    const locked = await fetch(`http://127.0.0.1:${port}/message`);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeWithin(1, 61);
    expect((await fetch(`http://127.0.0.1:${port}${PREFIX}/`)).status).toBe(200);
    expect(metro.hits).toHaveLength(1);
  });

  it('blocks /swipe-token and path traversal even with a valid secret', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort);
    for (const path of [
      `${PREFIX}/swipe-token`,
      `${PREFIX}/swipe-token/`,
      `${PREFIX}/SWIPE-TOKEN`,
      `${PREFIX}/swipe%2Dtoken`,
      `${PREFIX}/swipe%2dtoken`,
      `${PREFIX}/swipe%252Dtoken`,
      `${PREFIX}/%73wipe-token`,
      `${PREFIX}/a/%2e%2e/swipe-token`,
      `${PREFIX}/%2e%2e/swipe-token`,
      `${PREFIX}/a/..%2fswipe-token`,
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      expect([400, 404, 401]).toContain(response.status);
    }
    expect(metro.hits).toHaveLength(0);
  });

  it.each([
    '/json/list',
    '/json',
    '/open-debugger?target=1',
    '/open-debugger.x',
    '/open-url',
    '/_expo/open?platform=ios',
    '/_expo/touch',
    '/_expo/debugger?appId=host.exp.Exponent',
    '/open-stack-frame',
    '//x/json/list',
    '/%2fx/json/list',
  ])('does not forward %s, which controls the Mac or the debugger', async (path) => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort);
    const response = await fetch(`http://127.0.0.1:${port}${PREFIX}${path}`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(404);
    expect(metro.hits).toHaveLength(0);
  });

  it('does not open a debugger websocket to the apps connected to Metro', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort);
    const debug = await upgrade(port, `${PREFIX}/inspector/debug?device=1&page=1`, 'Origin: http://localhost\r\n');
    expect(debug.status).toContain('404');
    expect(metro.upgrades).toHaveLength(0);
    expect((await upgrade(port, `${PREFIX}/inspector/network?device=1`)).status).toContain('101');
  });

  it('ends a bundle download that is still being built when its credential is revoked', async () => {
    const building = Promise.withResolvers<ServerResponse>();
    const metro = createServer((_req, res) => building.resolve(res));
    cleanup.push(() => void metro.close());
    const { proxy, port } = await startProxy(await listen(metro));
    const download = fetch(`http://127.0.0.1:${port}${PREFIX}/index.bundle`)
      .then((response) => response.text())
      .catch(() => 'closed');
    const bundle = await building.promise;
    proxy.closeSecret(SECRET);
    bundle.writeHead(200, { 'content-type': 'application/javascript' });
    bundle.end('projectSource();');
    expect(await download).toBe('closed');
  });

  it('rejects request bodies over the cap with 413', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, { maxRequestBytes: 32 });
    const response = await fetch(`http://127.0.0.1:${port}${PREFIX}/echo`, {
      method: 'POST',
      body: 'x'.repeat(64),
    });
    expect(response.status).toBe(413);
    expect(metro.hits).toHaveLength(0);
  });

  it('forwards authenticated websocket upgrades and rejects unauthenticated ones', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort, { limiter: new RateLimiter({ maxFailures: 100 }) });

    const ok = await upgrade(port, `${PREFIX}/hot?bundleEntry=index.bundle`);
    expect(ok.status).toContain('101');
    expect(ok.data).toContain('echo:ping');
    expect(metro.upgrades).toEqual(['/hot?bundleEntry=index.bundle']);

    const message = await upgrade(port, `${PREFIX}/message?role=ios`);
    expect(message.status).toContain('101');
    expect(message.data).toContain('echo:ping');

    const unauth = await upgrade(port, '/hot');
    expect(unauth.status).toContain('401');
    expect(metro.upgrades).toHaveLength(2);

    const wrong = await upgrade(port, `/m/${'w'.repeat(32)}/hot`);
    expect(wrong.status).toContain('401');
    expect(metro.upgrades).toHaveLength(2);
  });

  it.each(['//', '//:0/', 'http://[/'])('answers 401 to an upgrade for the malformed target %s', async (target) => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port } = await startProxy(metroPort);
    expect((await upgrade(port, target)).status).toContain('401');
    expect((await fetch(`http://127.0.0.1:${port}${PREFIX}/`)).status).toBe(200);
  });

  it('does not pass requests to Metro after an upgrade that Metro did not accept', async () => {
    const urls: string[] = [];
    const metro = createServer((req, res) => {
      urls.push(req.url ?? '');
      res.end(req.url === '/swipe-token' ? 'super-secret-token' : 'plain');
    });
    cleanup.push(() => {
      metro.closeAllConnections();
      metro.close();
    });
    const { port } = await startProxy(await listen(metro));
    const smuggled = 'GET /swipe-token HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n';
    const received = await new Promise<string>((resolve, reject) => {
      let text = '';
      const socket = connect(port, '127.0.0.1', () => {
        socket.write(
          `GET ${PREFIX}/status HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n${smuggled}`,
        );
      });
      socket.setTimeout(SOCKET_TIMEOUT_MS, () => socket.destroy(new Error('proxy kept the connection open')));
      socket.once('data', () => socket.write(smuggled));
      socket.on('data', (chunk) => (text += chunk.toString('utf8')));
      socket.on('error', reject);
      socket.on('close', () => resolve(text));
    });
    expect(received).not.toContain('super-secret-token');
    expect(received).toStartWith('HTTP/1.1 502');
    expect(urls).toEqual(['/status']);
  });

  it('answers 502 when Metro drops an upgrade without replying', async () => {
    const metro = createServer();
    metro.on('upgrade', (_req, socket) => socket.destroy());
    cleanup.push(() => {
      metro.close();
    });
    const { port } = await startProxy(await listen(metro));
    expect((await upgrade(port, `${PREFIX}/unknown`)).status).toContain('502');
  });

  it('closes open websocket connections when their secret is revoked', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { proxy, port } = await startProxy(metroPort);
    const socket = await openHotSocket(port);
    proxy.closeSecret(SECRET);
    await socket.closed;
    expect(metro.upgrades).toEqual(['/hot']);
  });

  it('logs a failed request without the metro secret', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { port, logs } = await startProxy(metroPort, {
      publicHost: () => {
        throw new Error('tunnel is gone');
      },
    });
    const response = await fetch(`http://127.0.0.1:${port}${PREFIX}/`);
    expect(response.status).toBe(500);
    expect(logs).toEqual(['[swipe] metro proxy error: tunnel is gone']);
  });

  it('close() ends open websocket connections and stops listening', async () => {
    const metro = fakeMetro();
    const metroPort = await listen(metro.server);
    const { proxy, port } = await startProxy(metroPort);
    const socket = await openHotSocket(port);
    void proxy.close();
    await socket.closed;
    await expect(fetch(`http://127.0.0.1:${port}${PREFIX}/`)).rejects.toThrow();
  });
});

function fakeMetroSafe() {
  return fakeMetro();
}
