import { describe, expect, it } from 'bun:test';
import { generateToken } from './security';
import {
  formatRemoteStartup,
  parseTunnelUrl,
  startRemoteTunnel,
  runShutdown,
  type TunnelProcess,
  type TunnelRunner,
} from './remote';

const CONNECTED_LINE = 'INF Registered tunnel connection connIndex=0 event=0 ip=198.41.192.167 protocol=quic';
const isHttp2 = (args: string[]) => args.join(' ').includes('--protocol http2');

function fakeRunner(
  options: { available?: boolean; lines?: string[]; failStart?: boolean; silentStarts?: number; exitingStarts?: number; connects?: (args: string[]) => boolean } = {},
) {
  const state = {
    starts: 0,
    stops: 0,
    args: [] as string[],
    allArgs: [] as string[][],
    resolveExit: () => {},
  };
  const runner: TunnelRunner = {
    available: async () => options.available ?? true,
    start: (args, startOptions) => {
      state.starts += 1;
      state.args = args;
      state.allArgs.push(args);
      if (options.failStart) throw new Error('spawn failed');
      let resolveExit: (code: number | null) => void = () => {};
      const exited = new Promise<number | null>((resolve) => {
        resolveExit = resolve;
      });
      state.resolveExit = () => resolveExit(0);
      const exits = state.starts <= (options.exitingStarts ?? 0);
      if (exits) queueMicrotask(() => resolveExit(1));
      const silent = exits || state.starts <= (options.silentStarts ?? 0);
      for (const line of silent ? [] : options.lines ?? [
        'INF Thank you for trying Cloudflare Tunnel.',
        'INF |  https://abc-def-123.trycloudflare.com  |',
      ]) {
        queueMicrotask(() => startOptions.onLine(line));
      }
      if (!silent && !options.lines && (options.connects?.(args) ?? true)) {
        queueMicrotask(() => startOptions.onLine(CONNECTED_LINE));
      }
      return {
        exited,
        stop: async () => {
          state.stops += 1;
          resolveExit(0);
        },
      };
    },
  };
  return { runner, state };
}

describe('parseTunnelUrl', () => {
  it('extracts a cloudflared quick tunnel URL', () => {
    expect(parseTunnelUrl('INF |  https://abc-def-123.trycloudflare.com  |')).toBe(
      'https://abc-def-123.trycloudflare.com',
    );
    expect(parseTunnelUrl('no url here')).toBeNull();
    expect(parseTunnelUrl('http://abc.trycloudflare.com')).toBeNull();
    expect(parseTunnelUrl('https://evil.example')).toBeNull();
  });
});

describe('startRemoteTunnel', () => {
  it('starts cloudflared for the local server and returns the public URL', async () => {
    const { runner, state } = fakeRunner();
    const result = await startRemoteTunnel({ port: 4318, runner });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.url).toBe('https://abc-def-123.trycloudflare.com');
    expect(state.args).toEqual(['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:4318']);
    await result.stop();
    await result.stop();
    expect(state.stops).toBe(1);
  });

  it.each([
    CONNECTED_LINE,
    'INF Connection 5f194042-a739-49b7-8b0d-c6b4f1a2742a registered connIndex=0 location=ATL',
  ])('waits for cloudflared to connect: %s', async (connectedLine) => {
    let emit: (line: string) => void = () => {};
    const runner: TunnelRunner = {
      available: async () => true,
      start: (_args, { onLine }) => {
        emit = onLine;
        return { exited: new Promise(() => {}), stop: async () => {} };
      },
    };
    let settled = false;
    const pending = startRemoteTunnel({ port: 4318, runner }).finally(() => {
      settled = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    emit('INF |  https://abc-def-123.trycloudflare.com  |');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    emit(connectedLine);
    expect(await pending).toMatchObject({ ok: true, protocol: 'auto' });
  });

  it('starts again over HTTP/2 at once when the tunnel does not connect', async () => {
    const { runner, state } = fakeRunner({ connects: isHttp2 });
    const logs: string[] = [];
    const result = await startRemoteTunnel({
      port: 4318,
      runner,
      connectTimeoutMs: 5,
      retryDelaysMs: [],
      log: (line) => logs.push(line),
    });
    expect(result).toMatchObject({ ok: true, protocol: 'http2' });
    expect(state.allArgs).toEqual([
      ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:4318'],
      ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:4318'],
    ]);
    expect(state.stops).toBe(1);
    expect(logs).toEqual([
      '[swipe] the tunnel did not connect. This network may block UDP, so Swipe is trying again over HTTP/2.',
    ]);
  });

  it('uses HTTP/2 from the start when told to', async () => {
    const { runner, state } = fakeRunner({ connects: isHttp2 });
    const result = await startRemoteTunnel({ port: 4318, runner, protocol: 'http2', connectTimeoutMs: 5 });
    expect(result).toMatchObject({ ok: true, protocol: 'http2' });
    expect(state.starts).toBe(1);
  });

  it('keeps a tunnel that reports no connection over HTTP/2 either, and leaves the address check to decide', async () => {
    const { runner, state } = fakeRunner({ connects: () => false });
    const result = await startRemoteTunnel({ port: 4318, runner, connectTimeoutMs: 5, retryDelaysMs: [1, 1] });
    expect(result).toMatchObject({ ok: true, protocol: 'http2' });
    expect(state.starts).toBe(2);
    expect(state.stops).toBe(1);
  });

  it('reports a missing tunnel tool without starting anything', async () => {
    const { runner, state } = fakeRunner({ available: false });
    const result = await startRemoteTunnel({ port: 4318, runner });
    expect(result).toEqual({ ok: false, reason: 'missing-tool' });
    expect(state.starts).toBe(0);
  });

  it('times out and stops the tunnel when no URL is printed', async () => {
    const { runner, state } = fakeRunner({ lines: ['INF starting'] });
    const result = await startRemoteTunnel({ port: 4318, runner, timeoutMs: 20, retryDelaysMs: [] });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(state.stops).toBe(1);
  });

  it('reports a failed start', async () => {
    const { runner } = fakeRunner({ failStart: true });
    const result = await startRemoteTunnel({ port: 4318, runner });
    expect(result).toMatchObject({ ok: false, reason: 'failed' });
  });

  it.each([
    ['prints no address', { silentStarts: 1 }, 'timeout'],
    ['exits', { exitingStarts: 1 }, 'cloudflared exited with code 1'],
  ])('starts again when cloudflared %s', async (_label, failure, reason) => {
    const { runner, state } = fakeRunner(failure);
    const logs: string[] = [];
    const result = await startRemoteTunnel({
      port: 4318,
      runner,
      timeoutMs: 20,
      retryDelaysMs: [1, 1],
      log: (line) => logs.push(line),
    });
    expect(result.ok).toBe(true);
    expect(state.starts).toBe(2);
    expect(state.stops).toBe(1);
    expect(logs).toEqual([`[swipe] the tunnel did not start (${reason}). Trying again in 1 s.`]);
  });

  it('gives up after the last retry and leaves nothing running', async () => {
    const { runner, state } = fakeRunner({ silentStarts: 9 });
    const result = await startRemoteTunnel({ port: 4318, runner, timeoutMs: 5, retryDelaysMs: [1, 1] });
    expect(result).toEqual({ ok: false, reason: 'timeout' });
    expect(state.starts).toBe(3);
    expect(state.stops).toBe(3);
  });

  it('does not retry when cloudflared cannot be spawned', async () => {
    const { runner, state } = fakeRunner({ failStart: true });
    await startRemoteTunnel({ port: 4318, runner, retryDelaysMs: [1, 1] });
    expect(state.starts).toBe(1);
  });
});

describe('runShutdown', () => {
  it('stops the tunnel and closes the server before exiting', async () => {
    const calls: string[] = [];
    const tunnel: TunnelProcess = {
      exited: Promise.resolve(0),
      stop: async () => {
        calls.push('tunnel.stop');
      },
    };
    await runShutdown({
      tunnel,
      closePool: () => calls.push('pool.close'),
      closeServer: (done) => {
        calls.push('server.close');
        done();
      },
      exit: (code) => calls.push(`exit:${code}`),
    });
    expect(calls).toEqual(['tunnel.stop', 'pool.close', 'server.close', 'exit:0']);
  });
});

describe('runShutdown with multiple tunnels', () => {
  it('stops every tunnel and closes the proxy before the pool and server', async () => {
    const calls: string[] = [];
    const make = (name: string): TunnelProcess => ({
      exited: Promise.resolve(0),
      stop: async () => {
        calls.push(`${name}.stop`);
      },
    });
    await runShutdown({
      tunnels: [make('metro'), make('swipe')],
      closeProxy: async () => {
        calls.push('proxy.close');
      },
      closePool: () => calls.push('pool.close'),
      closeServer: (done) => {
        calls.push('server.close');
        done();
      },
      exit: (code) => calls.push(`exit:${code}`),
    });
    expect(calls).toEqual(['metro.stop', 'swipe.stop', 'proxy.close', 'pool.close', 'server.close', 'exit:0']);
  });
});

describe('formatRemoteStartup', () => {
  it('prints the warning, address, pairing link with code in the fragment, QR and never the token', () => {
    const text = formatRemoteStartup({
      url: 'https://abc-def.trycloudflare.com',
      scheme: 'swipeshop',
      code: 'one-time-code-123',
      ttlMs: 10 * 60_000,
    });
    expect(text).toContain('remote mode: this server can change your app\'s source');
    expect(text).toContain('[swipe] remote address: https://abc-def.trycloudflare.com');
    expect(text).toContain(
      '[swipe] pairing link: swipeshop://pair?server=https%3A%2F%2Fabc-def.trycloudflare.com#code=one-time-code-123',
    );
    expect(text).toContain('expires in 10 minutes');
    expect(text).toContain('█');
    expect(text).not.toContain('token');
  });

  it('generates a token with at least 128 bits of entropy', () => {
    const token = generateToken();
    expect(token).toMatch(/^[0-9a-f]+$/);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(generateToken()).not.toBe(token);
  });
});
