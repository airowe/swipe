import { writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'bun:test';
import type { Dial } from './linkProxy';
import {
  checkLinkHost,
  DEFAULT_CHROME_PATH,
  findChrome,
  isPrivateAddress,
  LinkScreenshotError,
  screenshotUrl,
  validateLinkUrl,
  type CommandRunner,
} from './linkScreenshot';

function pngWithSize(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '127.5.5.5',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.10.10',
    '0.0.0.0',
    '100.64.0.1',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd12:3456::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '::7f00:1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b::10.0.0.1',
    '2002:7f00:1::',
    '2002:c0a8:101::1',
    'fec0::1',
    'ff02::1',
    'not:an:address',
  ])('%s is private or local', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '93.184.216.34',
    '172.32.0.1',
    '2606:2800:220:1:248:1893:25c8:1946',
    '::ffff:8.8.8.8',
    '64:ff9b::808:808',
    '2002:808:808::1',
  ])(
    '%s is public',
    (address) => {
      expect(isPrivateAddress(address)).toBe(false);
    },
  );
});

describe('validateLinkUrl', () => {
  it.each(['https://example.com', 'http://example.com/path?q=1', 'https://8.8.8.8/'])(
    'accepts %s',
    (raw) => {
      expect(validateLinkUrl(raw)).toEqual(new URL(raw));
    },
  );

  it.each([
    'ftp://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'example.com',
    'not a url',
    '',
  ])('rejects %p as not http(s)', (raw) => {
    const result = validateLinkUrl(raw);
    expect(typeof result).toBe('string');
    expect(result as string).toMatch(/http/i);
  });

  it.each([
    'http://localhost:3000',
    'http://127.0.0.1:4318/health',
    'http://192.168.1.5',
    'http://10.0.0.1',
    'http://172.16.0.1',
    'http://169.254.1.1',
    'http://[::1]/',
    'http://[fe80::1]/',
    'http://printer.local',
    'http://app.localhost',
    'http://example.com@127.0.0.1/',
  ])('refuses %s as private or local', (raw) => {
    const result = validateLinkUrl(raw);
    expect(typeof result).toBe('string');
    expect(result as string).toMatch(/private|local/i);
  });
});

describe('checkLinkHost', () => {
  const PUBLIC = '93.184.216.34';

  it('allows a hostname that resolves only to public addresses and returns the first', async () => {
    const decision = await checkLinkHost('example.com', async () => [PUBLIC, '2606:2800:220:1:248:1893:25c8:1946']);
    expect(decision).toEqual({ kind: 'allow', address: PUBLIC });
  });

  it.each(['8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946', '[2606:2800:220:1:248:1893:25c8:1946]'])(
    'allows the public literal %s without resolving',
    async (host) => {
      const decision = await checkLinkHost(host, async () => {
        throw new Error('should not resolve');
      });
      expect(decision).toEqual({ kind: 'allow', address: host.replace(/^\[|\]$/g, '') });
    },
  );

  it.each(['localhost', 'app.localhost', 'printer.local', 'LOCALHOST.', '127.0.0.1', '192.168.1.10', '::1', '[fe80::1]'])(
    'blocks %s without resolving',
    async (host) => {
      const decision = await checkLinkHost(host, async () => {
        throw new Error('should not resolve');
      });
      expect(decision).toEqual({ kind: 'block' });
    },
  );

  it.each([[['10.0.0.5']], [[PUBLIC, '192.168.0.2']], [['::ffff:127.0.0.1']]])(
    'blocks a hostname that resolves to %p',
    async (addresses) => {
      expect(await checkLinkHost('router.example.test', async () => addresses)).toEqual({ kind: 'block' });
    },
  );

  it('fails when resolution throws or finds nothing', async () => {
    const thrown = await checkLinkHost('nope.invalid', async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    });
    expect(thrown.kind).toBe('fail');
    const empty = await checkLinkHost('nope.invalid', async () => []);
    expect(empty.kind).toBe('fail');
  });
});

describe('screenshotUrl', () => {
  const png = pngWithSize(1280, 900);

  function runnerThatWritesPng(): CommandRunner {
    return async ({ args }) => {
      const shot = args.find((arg) => arg.startsWith('--screenshot='));
      if (!shot) throw new Error('missing --screenshot');
      await writeFile(shot.slice('--screenshot='.length), png);
      return '';
    };
  }

  it('screenshots a public page with headless Chrome and returns the image', async () => {
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const writePng = runnerThatWritesPng();
    const run: CommandRunner = async (input) => {
      calls.push({ cmd: input.cmd, args: input.args });
      return writePng(input);
    };
    const logs: string[] = [];
    let tick = 0;
    const result = await screenshotUrl({
      url: 'https://example.com',
      chromePath: '/Chrome',
      resolve: async () => ['93.184.216.34'],
      run,
      now: () => (tick += 1200),
      log: (line) => logs.push(line),
    });
    expect(result.url).toBe('https://example.com/');
    expect(result.mimeType).toBe('image/png');
    expect(result.width).toBe(1280);
    expect(result.height).toBe(900);
    expect(Buffer.from(result.base64, 'base64').equals(png)).toBe(true);
    expect(result.durationMs).toBe(1200);
    expect(calls[0].cmd).toBe('/Chrome');
    expect(calls[0].args).toContain('--headless=new');
    expect(calls[0].args).toContain('https://example.com/');
    expect(calls[0].args.some((arg) => arg.startsWith('--screenshot='))).toBe(true);
    expect(calls[0].args.some((arg) => /^--proxy-server=http:\/\/127\.0\.0\.1:\d+$/.test(arg))).toBe(true);
    expect(calls[0].args).toContain('--proxy-bypass-list=<-loopback>');
    expect(logs).toEqual([
      '[swipe] screenshot: url=example.com time=1200ms bytes=33 dims=1280x900',
    ]);
  });

  it('refuses a public hostname that resolves to a private address', async () => {
    const run: CommandRunner = async () => {
      throw new Error('Chrome should not run');
    };
    const error = await screenshotUrl({
      url: 'https://internal.example.com',
      resolve: async () => ['192.168.1.20'],
      run,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LinkScreenshotError);
    expect((error as LinkScreenshotError).code).toBe('blocked-address');
  });

  it('rejects an invalid URL before resolving', async () => {
    const error = await screenshotUrl({
      url: 'http://127.0.0.1/',
      resolve: async () => {
        throw new Error('should not resolve');
      },
      run: async () => '',
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LinkScreenshotError);
    expect((error as LinkScreenshotError).code).toBe('invalid-url');
  });

  it('reports a clear error when Chrome is missing', async () => {
    const error = await screenshotUrl({
      url: 'https://example.com',
      resolve: async () => ['93.184.216.34'],
      run: async () => {
        throw Object.assign(new Error('spawn Chrome ENOENT'), { code: 'ENOENT' });
      },
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LinkScreenshotError);
    expect((error as LinkScreenshotError).code).toBe('missing-chrome');
    expect((error as Error).message).toBe(
      'Google Chrome or Chromium was not found on the computer running Swipe. Install it, or set SWIPE_CHROME_PATH to its path.',
    );
  });

  it('runs the Chrome that findChrome picks', () => {
    const only = (path: string) => (file: string) => file === path;
    const PATH = '/usr/local/bin:/usr/bin';
    expect(findChrome({ SWIPE_CHROME_PATH: '/opt/chrome', PATH }, 'linux', only('/usr/bin/chromium'))).toBe('/opt/chrome');
    expect(findChrome({ PATH }, 'darwin', only('/usr/bin/chromium'))).toBe(DEFAULT_CHROME_PATH);
    expect(findChrome({ PATH }, 'linux', only('/usr/bin/google-chrome'))).toBe('/usr/bin/google-chrome');
    expect(findChrome({ PATH }, 'linux', only('/usr/bin/chromium'))).toBe('/usr/bin/chromium');
    expect(findChrome({ PATH }, 'linux', only('/usr/bin/chromium-browser'))).toBe('/usr/bin/chromium-browser');
    expect(findChrome({ PATH }, 'linux', () => false)).toBe('google-chrome');
  });

  it('reports a timeout', async () => {
    const error = await screenshotUrl({
      url: 'https://example.com',
      timeoutMs: 12_000,
      resolve: async () => ['93.184.216.34'],
      run: async () => {
        throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
      },
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LinkScreenshotError);
    expect((error as LinkScreenshotError).code).toBe('timeout');
    expect((error as Error).message).toContain('12s');
  });

  it('reports a DNS failure', async () => {
    const error = await screenshotUrl({
      url: 'https://nope.invalid',
      resolve: async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      },
      run: async () => '',
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LinkScreenshotError);
    expect((error as LinkScreenshotError).code).toBe('failed');
    expect((error as Error).message).toMatch(/resolve/i);
  });

  describe('redirects', () => {
    const ENTRY_HOST = 'public.example.test';
    const ENTRY_ADDRESS = '93.184.216.34';
    const NEXT_HOST = 'www.public.example.test';
    const NEXT_ADDRESS = '93.184.216.35';
    const PRIVATE_HOST = 'router.example.test';
    const MAX_HOPS = 5;
    const DNS: Record<string, string[]> = {
      [ENTRY_HOST]: [ENTRY_ADDRESS],
      [NEXT_HOST]: [NEXT_ADDRESS],
      [PRIVATE_HOST]: ['10.0.0.5'],
    };
    const resolve = async (host: string) => {
      const addresses = DNS[host];
      if (!addresses) throw new Error(`getaddrinfo ENOTFOUND ${host}`);
      return addresses;
    };

    let origin: Server | undefined;
    afterEach(async () => {
      await new Promise<void>((done) => (origin ? origin.close(() => done()) : done()));
      origin = undefined;
    });

    // A public site whose entry page redirects with the given status and Location.
    async function startOrigin(status: number, location: string) {
      const served: string[] = [];
      origin = createServer((req, res) => {
        served.push(`${req.headers.host}${req.url}`);
        if (req.headers.host === ENTRY_HOST) {
          res.writeHead(status, { location, connection: 'close' });
          res.end();
        } else {
          res.writeHead(200, { 'content-type': 'text/html', connection: 'close' });
          res.end('<h1>public</h1>');
        }
      });
      await new Promise<void>((done) => origin!.listen(0, '127.0.0.1', done));
      const port = (origin.address() as AddressInfo).port;
      const dialed: string[] = [];
      const publicAddresses = new Set([ENTRY_ADDRESS, NEXT_ADDRESS]);
      const dial: Dial = (address, targetPort) => {
        dialed.push(`${address}:${targetPort}`);
        if (!publicAddresses.has(address)) throw new Error(`test dial refused ${address}`);
        return connect(port, '127.0.0.1');
      };
      return { served, dialed, dial };
    }

    function proxiedGet(proxyPort: number, url: string): Promise<{ status: number; location?: string }> {
      return new Promise((done, fail) => {
        const socket = connect(proxyPort, '127.0.0.1');
        let raw = '';
        socket.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
        socket.on('error', fail);
        socket.on('close', () => {
          const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(raw)?.[1] ?? 0);
          const location = /\r\nlocation: ([^\r]+)/i.exec(raw)?.[1];
          done({ status, location });
        });
        socket.write(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nProxy-Connection: keep-alive\r\n\r\n`);
      });
    }

    // Stands in for Chrome: loads the page through --proxy-server, follows
    // redirects, and writes a screenshot even when a hop fails (as Chrome
    // does for its own error page).
    function chromeThroughProxy(): CommandRunner {
      const writePng = runnerThatWritesPng();
      return async (input) => {
        const proxyArg = input.args.find((arg) => arg.startsWith('--proxy-server='));
        if (!proxyArg) throw new Error('Chrome was started without a proxy');
        const proxyPort = Number(new URL(proxyArg.slice('--proxy-server='.length)).port);
        let url = input.args[input.args.length - 1];
        for (let hop = 0; hop < MAX_HOPS; hop += 1) {
          const response = await proxiedGet(proxyPort, url);
          if (response.status < 300 || response.status >= 400 || !response.location) break;
          url = new URL(response.location, url).toString();
        }
        return writePng(input);
      };
    }

    it.each([
      ['127.0.0.1', 302, 'http://127.0.0.1:4318/health'],
      ['a 192.168.x.x address', 301, 'http://192.168.1.10/admin'],
      ['a hostname that resolves to a private address', 307, `http://${PRIVATE_HOST}/`],
      ['IPv6 loopback', 308, 'http://[::1]:8081/'],
      ['localhost', 302, 'http://localhost:8081/status'],
    ])('refuses a public link that redirects to %s (%d)', async (_label, status, location) => {
      const { served, dialed, dial } = await startOrigin(status, location);
      const error = await screenshotUrl({
        url: `http://${ENTRY_HOST}/`,
        resolve,
        dial,
        run: chromeThroughProxy(),
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(LinkScreenshotError);
      expect((error as LinkScreenshotError).code).toBe('blocked-address');
      expect(dialed).toEqual([`${ENTRY_ADDRESS}:80`]);
      expect(served).toEqual([`${ENTRY_HOST}/`]);
    });

    it.each([301, 302, 307, 308])('follows a %d redirect to another public host', async (status) => {
      const { served, dialed, dial } = await startOrigin(status, `http://${NEXT_HOST}/landing`);
      const result = await screenshotUrl({
        url: `http://${ENTRY_HOST}/`,
        resolve,
        dial,
        run: chromeThroughProxy(),
      });
      expect(result.width).toBe(1280);
      expect(dialed).toEqual([`${ENTRY_ADDRESS}:80`, `${NEXT_ADDRESS}:80`]);
      expect(served).toEqual([`${ENTRY_HOST}/`, `${NEXT_HOST}/landing`]);
    });
  });
});
