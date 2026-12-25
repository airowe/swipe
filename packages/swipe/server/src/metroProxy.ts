import {
  createServer,
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
} from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';
import { RateLimiter, clientAddress } from './security';

const METRO_HOST = '127.0.0.1';
export const MAX_PROXY_REQUEST_BYTES = 1024 * 1024;
export const MAX_BUNDLE_BYTES = 128 * 1024 * 1024;

const SECRET_PATTERN = /^\/m\/([A-Za-z0-9_-]{16,128})(\/.*)?$/;
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
// The server token, and the Metro routes that run the debugger, or open or create
// things on the Mac. Not every Metro checks the forwarding headers before serving those.
const BLOCKED_PATHS = [
  '/swipe-token',
  '/json',
  '/inspector/debug',
  '/open-debugger',
  '/open-url',
  '/open-stack-frame',
  '/_expo/open',
  '/_expo/debugger',
  '/_expo/touch',
];

export type MetroBootstrap = { serverUrl: string; code?: string };

export type MetroProxyOptions = {
  metroPort: number;
  publicHost: () => string | null;
  authorize: (secret: string) => boolean;
  bootstrapFor: (secret: string) => MetroBootstrap | null;
  authLimiter?: RateLimiter;
  trustProxy?: boolean;
  log?: (line: string) => void;
  maxRequestBytes?: number;
};

export type MetroProxy = {
  server: Server;
  listen: () => Promise<number>;
  port: () => number;
  closeSecret: (secret: string) => void;
  close: () => Promise<void>;
};

const ASSET_REGEX_LITERAL = String.raw`/^https?:\/\/.*?\//`;
const ASSET_REGEX_PATCHED = String.raw`/^https?:\/\/[^/]+\/(?:m\/[A-Za-z0-9_-]+\/)?/`;

function websocketPatch(prefix: string): string {
  const literal = JSON.stringify(prefix);
  return `;(function(){try{var g=typeof global!=='undefined'?global:globalThis;var p=${literal};var W=g.WebSocket;if(typeof W==='function'&&!W.__swipePatched){function S(url,protocols){try{if(typeof url==='string'&&/^(?:https?|wss?):\\/\\//i.test(url)){var u=new URL(url);var q=u.pathname;if((q==='/hot'||q==='/message'||q.indexOf('/inspector')===0)&&q.indexOf(p)!==0){u.pathname=p+q;url=u.toString();}}}catch(e){}var ws=protocols===undefined?new W(url):new W(url,protocols);try{var send=ws.send.bind(ws);ws.send=function(data){try{if(typeof data==='string'&&data.indexOf(p)!==-1)data=data.split(p).join('');}catch(e){}return send(data);};}catch(e){}return ws;}S.prototype=W.prototype;S.CONNECTING=W.CONNECTING;S.OPEN=W.OPEN;S.CLOSING=W.CLOSING;S.CLOSED=W.CLOSED;S.__swipePatched=true;g.WebSocket=S;}}catch(e){}})();\n`;
}

export function transformMultipartBundle(
  body: string,
  boundary: string,
  input: { prefix: string; bootstrap: MetroBootstrap },
): string {
  const separator = `\r\n--${boundary}`;
  const pieces = body.split(separator);
  return pieces
    .map((piece, index) => {
      if (index === 0) return piece;
      if (piece.startsWith('--')) return piece;
      const headerEnd = piece.indexOf('\r\n\r\n');
      if (headerEnd === -1) return piece;
      const headers = piece.slice(0, headerEnd);
      if (!/content-type:\s*application\/javascript/i.test(headers)) return piece;
      const content = piece.slice(headerEnd + 4);
      const output = transformBundle(content, input);
      const length = Buffer.byteLength(output, 'utf8');
      const updatedHeaders = headers.replace(/content-length:\s*\d+/i, `Content-Length: ${length}`);
      return `${updatedHeaders}\r\n\r\n${output}`;
    })
    .join(separator);
}

export function transformBundle(
  source: string,
  input: { prefix: string; bootstrap: MetroBootstrap },
): string {
  const preamble = `;(function(){try{var g=typeof global!=='undefined'?global:globalThis;g.__SWIPE_METRO_PREFIX__=${JSON.stringify(input.prefix)};g.__SWIPE_PAIRING__=${JSON.stringify(input.bootstrap)};}catch(e){}})();\n`;
  const rewritten = source.split(ASSET_REGEX_LITERAL).join(ASSET_REGEX_PATCHED);
  const suffix = rewritten.endsWith('\n') ? '' : '\n';
  return `${preamble}${rewritten}${suffix}${websocketPatch(input.prefix)}`;
}

function parsePrefixPath(rawUrl: string): { secret: string; rest: string; search: string } | null {
  let url: URL;
  try {
    url = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    return null;
  }
  const match = SECRET_PATTERN.exec(url.pathname);
  if (!match) return null;
  return {
    secret: match[1],
    rest: match[2] ?? '/',
    search: url.search,
  };
}

function safeRestPath(rest: string): string | null {
  // Metro would read the first segment after `//` as a host and route on the rest.
  if (!rest.startsWith('/') || rest.startsWith('//')) return null;
  if (rest.includes('\0')) return null;
  const decodedSegments: string[] = [];
  for (const segment of rest.split('/')) {
    let decoded = segment;
    for (let pass = 0; pass < 4; pass += 1) {
      let next: string;
      try {
        next = decodeURIComponent(decoded);
      } catch {
        if (pass === 0) return null;
        break;
      }
      if (next === decoded) break;
      decoded = next;
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) {
      return null;
    }
    decodedSegments.push(decoded);
  }
  const lower = decodedSegments.join('/').toLowerCase();
  for (const blocked of BLOCKED_PATHS) {
    if (lower === blocked || lower.startsWith(`${blocked}/`) || lower.startsWith(`${blocked}.`)) return null;
  }
  return rest;
}

function upstreamHeaders(
  req: IncomingMessage,
  publicHost: string | null,
  metroPort: number,
): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'accept-encoding' || lower === 'forwarded') continue;
    if (lower.startsWith('x-forwarded-') || HOP_BY_HOP.has(lower)) continue;
    headers[lower] = value;
  }
  headers.host = `${METRO_HOST}:${metroPort}`;
  headers['accept-encoding'] = 'identity';
  if (publicHost) {
    headers.forwarded = `host=${publicHost};proto=https`;
    headers['x-forwarded-host'] = publicHost;
    headers['x-forwarded-proto'] = 'https';
  }
  return headers;
}

function responseHeaders(upstream: IncomingMessage, contentLength?: number): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(upstream.headers)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    headers[lower] = value;
  }
  if (contentLength !== undefined) headers['content-length'] = contentLength;
  return headers;
}

const SWITCHING_PROTOCOLS = 'HTTP/1.1 101';

function unauthorized(socket: Duplex, status: 400 | 401 | 404 | 429 | 502): void {
  const text =
    status === 400
      ? 'Bad Request'
      : status === 429
        ? 'Too Many Requests'
        : status === 404
          ? 'Not Found'
          : status === 502
            ? 'Bad Gateway'
            : 'Unauthorized';
  try {
    socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    socket.destroy();
  }
}

export function createMetroProxy(options: MetroProxyOptions): MetroProxy {
  const authLimiter = options.authLimiter ?? new RateLimiter();
  const rootLimiter = new RateLimiter();
  const maxRequestBytes = options.maxRequestBytes ?? MAX_PROXY_REQUEST_BYTES;
  const log = options.log ?? (() => {});
  const sockets = new Set<Duplex>();
  const secretConnections = new Map<string, Set<{ socket: Duplex; upstream: Duplex | ClientRequest }>>();
  let listeningPort = 0;

  const track = (secret: string, socket: Duplex, upstream: Duplex | ClientRequest): (() => void) => {
    const connection = { socket, upstream };
    const connections = secretConnections.get(secret) ?? new Set();
    connections.add(connection);
    secretConnections.set(secret, connections);
    return () => {
      connections.delete(connection);
      if (connections.size === 0 && secretConnections.get(secret) === connections) secretConnections.delete(secret);
    };
  };

  const authenticate = (
    rawUrl: string | undefined,
    headers: Record<string, string | string[] | undefined>,
    remoteAddress: string | undefined,
  ):
    | { ok: true; secret: string; rest: string; search: string }
    | { ok: false; status: 400 | 401 | 404 }
    | { ok: false; status: 429; retryAfterMs: number } => {
    const address = clientAddress(headers, remoteAddress, {
      trustProxy: options.trustProxy === true,
    });
    const parsed = parsePrefixPath(rawUrl ?? '/');
    const limiter = parsed ? authLimiter : rootLimiter;
    const limit = limiter.check(address);
    if (!limit.allowed) return { ok: false, status: 429, retryAfterMs: limit.retryAfterMs };
    if (!parsed || !options.authorize(parsed.secret)) {
      limiter.fail(address);
      return { ok: false, status: 401 };
    }
    limiter.reset(address);
    const rest = safeRestPath(parsed.rest);
    if (rest === null) return { ok: false, status: 404 };
    return { ok: true, secret: parsed.secret, rest, search: parsed.search };
  };

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const auth = authenticate(req.url, req.headers, req.socket.remoteAddress);
        if (!auth.ok) {
          if (auth.status === 429) {
            res.setHeader('retry-after', String(Math.ceil(auth.retryAfterMs / 1000)));
            res.writeHead(429, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'too many failed attempts' }));
            return;
          }
          if (auth.status === 404) {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'not found' }));
            return;
          }
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }

        let body: Buffer | null = null;
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const chunks: Buffer[] = [];
          let size = 0;
          try {
            for await (const chunk of req) {
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              size += buffer.length;
              if (size > maxRequestBytes) {
                res.writeHead(413, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ error: 'request body too large' }));
                req.resume();
                return;
              }
              chunks.push(buffer);
            }
          } catch {
            if (!res.headersSent) {
              res.writeHead(400, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ error: 'could not read request body' }));
            }
            return;
          }
          body = Buffer.concat(chunks);
        }

        const publicHost = options.publicHost();
        const targetPath = `${auth.rest}${auth.search}`;
        const headers = upstreamHeaders(req, publicHost, options.metroPort);
        if (body) headers['content-length'] = body.length;

        const isBundlePath = req.method === 'GET' && auth.rest.endsWith('.bundle');
        const upstream = httpRequest(
          {
            host: METRO_HOST,
            port: options.metroPort,
            method: req.method,
            path: targetPath,
            headers,
          },
          (upRes) => {
            const status = upRes.statusCode ?? 502;
            const contentType = String(upRes.headers['content-type'] ?? '').toLowerCase();
            const isMultipart = contentType.includes('multipart/mixed');
            const shouldTransform =
              isBundlePath && status === 200 && (contentType.includes('javascript') || isMultipart);
            if (!shouldTransform) {
              res.writeHead(status, responseHeaders(upRes));
              upRes.pipe(res);
              return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            let tooLarge = false;
            upRes.on('data', (chunk: Buffer) => {
              if (tooLarge) return;
              size += chunk.length;
              if (size > MAX_BUNDLE_BYTES) {
                tooLarge = true;
                upRes.destroy();
                if (!res.headersSent) {
                  res.writeHead(502, { 'content-type': 'application/json' });
                  res.end(JSON.stringify({ error: 'bundle too large' }));
                }
                return;
              }
              chunks.push(chunk);
            });
            upRes.on('end', () => {
              if (tooLarge) return;
              const bootstrap = options.bootstrapFor(auth.secret);
              const source = Buffer.concat(chunks).toString('utf8');
              const transformInput = {
                prefix: `/m/${auth.secret}`,
                bootstrap: bootstrap ?? { serverUrl: '' },
              };
              const boundaryMatch = /boundary="?([^";]+)"?/i.exec(
                String(upRes.headers['content-type'] ?? ''),
              );
              const output =
                isMultipart && boundaryMatch
                  ? transformMultipartBundle(source, boundaryMatch[1], transformInput)
                  : transformBundle(source, transformInput);
              const payload = Buffer.from(output, 'utf8');
              const outHeaders = responseHeaders(upRes, payload.length);
              outHeaders['content-type'] = upRes.headers['content-type'] ?? 'application/javascript';
              res.writeHead(status, outHeaders);
              res.end(payload);
            });
            upRes.on('error', () => {
              if (!res.headersSent) {
                res.writeHead(502, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ error: 'bad gateway' }));
              } else {
                res.end();
              }
            });
          },
        );
        upstream.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'bad gateway' }));
          } else {
            res.end();
          }
        });
        res.on('close', track(auth.secret, req.socket, upstream));
        if (body) upstream.end(body);
        else upstream.end();
      } catch (error) {
        log(`[swipe] metro proxy error: ${(error as Error).message}`);
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'proxy error' }));
        } else {
          res.end();
        }
      }
    })();
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const auth = authenticate(req.url, req.headers, req.socket.remoteAddress);
    if (!auth.ok) {
      unauthorized(socket, auth.status);
      return;
    }
    const publicHost = options.publicHost();
    const headers = upstreamHeaders(req, publicHost, options.metroPort);
    headers.connection = 'Upgrade';
    headers.upgrade = req.headers.upgrade ?? 'websocket';
    const targetPath = `${auth.rest}${auth.search}`;
    const lines = [`${req.method ?? 'GET'} ${targetPath} HTTP/1.1`];
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`);
    }
    const upstream = connect(options.metroPort, METRO_HOST, () => {
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    });
    // Until Metro switches protocols it would read client bytes as further HTTP
    // requests, which skip the path checks above.
    let reply = Buffer.alloc(0);
    let switched = false;
    const onReply = (chunk: Buffer) => {
      reply = Buffer.concat([reply, chunk]);
      if (reply.length < SWITCHING_PROTOCOLS.length) return;
      upstream.off('data', onReply);
      if (!reply.toString('latin1').startsWith(SWITCHING_PROTOCOLS)) {
        upstream.destroy();
        return;
      }
      switched = true;
      socket.write(reply);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    };
    upstream.on('data', onReply);
    sockets.add(upstream);
    const untrack = track(auth.secret, socket, upstream);
    const teardown = () => {
      untrack();
      sockets.delete(upstream);
      upstream.destroy();
      socket.destroy();
    };
    upstream.on('close', () => {
      untrack();
      sockets.delete(upstream);
      if (!switched && !socket.destroyed) unauthorized(socket, 502);
    });
    upstream.on('error', teardown);
    socket.on('error', teardown);
    socket.on('close', () => {
      untrack();
      sockets.delete(upstream);
      upstream.destroy();
    });
  });

  return {
    server,
    listen() {
      return new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', reject);
          const address = server.address();
          listeningPort = typeof address === 'object' && address ? address.port : 0;
          resolve(listeningPort);
        });
      });
    },
    port() {
      return listeningPort;
    },
    closeSecret(secret) {
      const connections = secretConnections.get(secret);
      if (!connections) return;
      for (const { socket, upstream } of connections) {
        upstream.destroy();
        socket.destroy();
      }
      secretConnections.delete(secret);
    },
    close() {
      return new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        secretConnections.clear();
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
