import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'bun:test';
import {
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
  ])('%s is private or local', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:2800:220:1:248:1893:25c8:1946'])(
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
      const result = validateLinkUrl(raw);
      expect(result).toBeInstanceOf(URL);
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
    expect((error as Error).message).toMatch(/Chrome/i);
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
});
