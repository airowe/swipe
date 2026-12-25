import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

// A loopback HTTP proxy for headless Chrome. Every connection Chrome makes
// (the page, each redirect hop, subresources, frames, WebSockets) arrives here
// as CONNECT host:port or an absolute-form http:// request. The host is checked
// by resolveTarget and the proxy dials the address it returned, so a redirect
// to a private address or a DNS answer that changes after the check never
// reaches a private address.

export type TargetDecision =
  | { kind: 'allow'; address: string }
  | { kind: 'block' }
  | { kind: 'fail'; message: string };

export type ResolveTarget = (host: string) => Promise<TargetDecision>;
export type Dial = (address: string, port: number) => Socket;

export type GuardedProxy = {
  port: number;
  blocked: () => string[];
  close: () => Promise<void>;
};

export type GuardedProxyOptions = {
  resolveTarget: ResolveTarget;
  dial?: Dial;
};

const MAX_HEAD_BYTES = 16 * 1024;
const HEAD_END = '\r\n\r\n';
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization']);

type Target = { host: string; port: number };
type ParsedHead =
  | { kind: 'connect'; target: Target }
  | { kind: 'forward'; target: Target; head: string }
  | { kind: 'bad' };

const defaultDial: Dial = (address, port) => connect(port, address);

function reply(socket: Socket, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
}

function bareHost(host: string): string {
  return host.replace(/^\[|\]$/g, '');
}

function parseAuthority(authority: string): Target | null {
  const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(authority);
  if (!match) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return null;
  return { host: bareHost(match[1]), port };
}

function parseHead(head: string): ParsedHead {
  const [requestLine, ...headerLines] = head.split('\r\n');
  const parts = requestLine.split(' ');
  if (parts.length !== 3) return { kind: 'bad' };
  const [method, target, version] = parts;
  if (method.toUpperCase() === 'CONNECT') {
    const parsed = parseAuthority(target);
    return parsed ? { kind: 'connect', target: parsed } : { kind: 'bad' };
  }
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { kind: 'bad' };
  }
  if (url.protocol !== 'http:' || !url.hostname) return { kind: 'bad' };
  const headers = headerLines.filter((line) => {
    const name = line.slice(0, line.indexOf(':')).trim().toLowerCase();
    return line.length > 0 && !HOP_BY_HOP.has(name);
  });
  const forwardedHead = [`${method} ${url.pathname}${url.search} ${version}`, ...headers, 'Connection: close'].join(
    '\r\n',
  );
  return {
    kind: 'forward',
    target: { host: bareHost(url.hostname), port: Number(url.port || 80) },
    head: `${forwardedHead}${HEAD_END}`,
  };
}

export async function startGuardedProxy(options: GuardedProxyOptions): Promise<GuardedProxy> {
  const dial = options.dial ?? defaultDial;
  const blocked: string[] = [];
  const sockets = new Set<Socket>();

  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  };

  const handle = async (client: Socket, parsed: ParsedHead, rest: Buffer) => {
    if (parsed.kind === 'bad') {
      reply(client, '400 Bad Request');
      return;
    }
    const decision = await options.resolveTarget(parsed.target.host);
    if (client.destroyed) return;
    if (decision.kind === 'block') {
      blocked.push(parsed.target.host);
      reply(client, '403 Forbidden');
      return;
    }
    if (decision.kind === 'fail') {
      reply(client, '502 Bad Gateway');
      return;
    }
    let upstream: Socket;
    try {
      upstream = dial(decision.address, parsed.target.port);
    } catch {
      reply(client, '502 Bad Gateway');
      return;
    }
    track(upstream);
    upstream.on('error', () => {
      if (!client.destroyed) reply(client, '502 Bad Gateway');
    });
    upstream.once('connect', () => {
      if (parsed.kind === 'connect') {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      } else {
        upstream.write(parsed.head);
      }
      if (rest.length > 0) upstream.write(rest);
      client.pipe(upstream);
      upstream.pipe(client);
    });
    client.on('close', () => upstream.destroy());
    upstream.on('close', () => client.end());
  };

  const server = createServer((client) => {
    track(client);
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf(HEAD_END);
      if (end === -1) {
        if (buffered.length > MAX_HEAD_BYTES) {
          client.off('data', onData);
          reply(client, '431 Request Header Fields Too Large');
        }
        return;
      }
      client.off('data', onData);
      client.pause();
      const parsed = parseHead(buffered.subarray(0, end).toString('latin1'));
      const rest = buffered.subarray(end + HEAD_END.length);
      handle(client, parsed, rest).catch(() => reply(client, '502 Bad Gateway'));
    };
    client.on('data', onData);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  return {
    port: (server.address() as AddressInfo).port,
    blocked: () => [...blocked],
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
