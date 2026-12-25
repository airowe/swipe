import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createSwipeServer, type SwipeServerOptions } from './server';
import { createDeviceStore } from './devices';
import { TOOL_FILE_ERROR } from './security';
import type { PullRequestManager } from './prMode';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

const CARD = `import { StyleSheet, View } from 'react-native';

export function Card() {
  return <View style={styles.card} />;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
  },
});
`;

const HOME = `import { View } from 'react-native';
import { Card } from './Card';

export function Home() {
  return (
    <View>
      <Card />
    </View>
  );
}
`;

function makeApp() {
  const base = mkdtempSync(join(tmpdir(), 'swipe-security-'));
  cleanup.push(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'app');
  const outside = join(base, 'outside');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  writeFileSync(join(root, 'src/theme.ts'), "export const theme = { colors: { accent: '#FF5A1F' } };\n");
  writeFileSync(join(root, 'src/RootLayout.tsx'), 'export function RootLayout() { return null; }\n');
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'src/escape.tsx'));
  symlinkSync(outside, join(root, 'escape-dir'));
  return { root, outside };
}

async function start(root: string, extra: Partial<SwipeServerOptions> = {}) {
  const server = createSwipeServer({
    root,
    ask: () => Promise.resolve(CARD),
    pollTimeoutMs: 50,
    ...extra,
  });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${address.port}`, server };
}

async function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const TOKEN = 'a'.repeat(48);

// Polls like the app does, so a slow machine only needs more polls.
async function finishedJob<T>(base: string, jobId: string, headers: Record<string, string> = {}): Promise<T> {
  for (;;) {
    const snapshot = (await (await fetch(`${base}/jobs/${jobId}?since=0`, { headers })).json()) as T & { done: boolean };
    if (snapshot.done) return snapshot;
  }
}

// The server locks an address out after this many wrong tokens or codes.
const ALLOWED_FAILURES = 5;

describe('token hardening', () => {
  it('gives missing and wrong tokens the same response and keeps /healthz minimal', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const healthz = await fetch(`${base}/healthz`);
    expect(healthz.status).toBe(200);
    expect(await healthz.json()).toEqual({ ok: true });

    const missing = await fetch(`${base}/health`);
    const wrong = await fetch(`${base}/health`, { headers: { 'x-swipe-token': 'b'.repeat(48) } });
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    const missingBody = await missing.json();
    expect(missingBody).toEqual(await wrong.json());
    expect(missingBody).toEqual({ error: 'unauthorized' });

    const ok = await fetch(`${base}/health`, { headers: { 'x-swipe-token': TOKEN } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, ready: true });
  });

  it('locks out an address after repeated failed token attempts', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${base}/health`, { headers: { 'x-swipe-token': 'wrong' } });
      expect(res.status).toBe(401);
    }
    const locked = await fetch(`${base}/health`, { headers: { 'x-swipe-token': TOKEN } });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeWithin(1, 61);
  });

  it.each([
    ['a plain request', { method: 'GET' }],
    ['the preflight of a page that tries to set the header', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example', 'access-control-request-headers': 'x-swipe-token' },
    }],
  ])('does not lock out the simulator over %s that carries no token', async (_label, init) => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    for (let i = 0; i < 20; i += 1) {
      expect((await fetch(`${base}/health`, init)).status).toBe(401);
    }
    expect((await fetch(`${base}/health`, { headers: { 'x-swipe-token': TOKEN } })).status).toBe(200);
  });

  it.each(['wrong', ''])('still locks out guesses of %j mixed with requests that carry no token', async (guess) => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    for (let i = 0; i < 5; i += 1) {
      expect((await fetch(`${base}/health`)).status).toBe(401);
      expect((await fetch(`${base}/health`, { headers: { 'x-swipe-token': guess } })).status).toBe(401);
    }
    expect((await fetch(`${base}/health`, { headers: { 'x-swipe-token': TOKEN } })).status).toBe(429);
  });

  it('forgets earlier wrong tokens after a correct one', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const statusWith = async (token: string) =>
      (await fetch(`${base}/health`, { headers: { 'x-swipe-token': token } })).status;
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < ALLOWED_FAILURES - 1; i += 1) expect(await statusWith('wrong')).toBe(401);
      expect(await statusWith(TOKEN)).toBe(200);
    }
  });

  it('does not let a client rotate CF-Connecting-IP to bypass the lockout', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    for (let i = 1; i <= 5; i += 1) {
      const res = await fetch(`${base}/health`, {
        headers: { 'x-swipe-token': 'wrong', 'cf-connecting-ip': `198.51.100.${i}` },
      });
      expect(res.status).toBe(401);
    }
    const locked = await fetch(`${base}/health`, {
      headers: { 'x-swipe-token': TOKEN, 'cf-connecting-ip': '198.51.100.99' },
    });
    expect(locked.status).toBe(429);
  });

  it('uses CF-Connecting-IP from the loopback tunnel peer in remote mode', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN, remote: true });
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${base}/health`, {
        headers: { 'x-swipe-token': 'wrong', 'cf-connecting-ip': '203.0.113.7' },
      });
      expect(res.status).toBe(401);
    }
    const locked = await fetch(`${base}/health`, {
      headers: { 'x-swipe-token': TOKEN, 'cf-connecting-ip': '203.0.113.7' },
    });
    expect(locked.status).toBe(429);
    const other = await fetch(`${base}/health`, {
      headers: { 'x-swipe-token': TOKEN, 'cf-connecting-ip': '203.0.113.8' },
    });
    expect(other.status).toBe(200);
  });

  it('never logs the token during requests', async () => {
    const { root } = makeApp();
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    };
    try {
      const { base } = await start(root, { token: TOKEN });
      await fetch(`${base}/health`, { headers: { 'x-swipe-token': TOKEN } });
      await fetch(`${base}/health`, { headers: { 'x-swipe-token': 'wrong' } });
      await post(base, '/adjust/inspect', { relativeFile: 'src/Card.tsx', name: 'Card' }, { 'x-swipe-token': TOKEN });
    } finally {
      console.log = original;
    }
    expect(logs.join('\n')).not.toContain(TOKEN);
  });
});

function rawPost(base: string, path: string, body: string, headers: Record<string, string>) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method: 'POST', headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

describe('browser pages and the token-free localhost server', () => {
  const edit = JSON.stringify({
    relativeFile: 'src/Card.tsx',
    name: 'Card',
    signature: '',
    allowedImports: ['react-native'],
    changes: [{ kind: 'style', styleName: 'card', property: 'borderRadius', value: 99 }],
  });

  it.each(['https://evil.example', 'null', 'http://localhost.evil.example', 'http://192.168.1.9'])(
    'refuses a source edit posted by a page from %s',
    async (origin) => {
      const { root } = makeApp();
      const { base } = await start(root);
      const res = await rawPost(base, '/adjust/keep', edit, { 'content-type': 'text/plain', origin });
      expect(res.status).toBe(403);
      expect(readFileSync(join(root, 'src/Card.tsx'), 'utf8')).toBe(CARD);
    },
  );

  it.each(['rebind.example:4318', 'rebind.example', 'localhost.evil.example:4318', '127.0.0.1.evil.example'])(
    'refuses a request whose Host is the DNS name %s',
    async (host) => {
      const { root } = makeApp();
      const { base } = await start(root);
      const res = await rawPost(base, '/adjust/preview', edit, { 'content-type': 'application/json', host });
      expect(res.status).toBe(403);
      expect(res.body).not.toContain('StyleSheet');
    },
  );

  it.each([
    { host: '127.0.0.1:4318' },
    { host: 'localhost:4318' },
    { host: '[::1]:4318' },
    { host: '10.0.2.2:4318' },
    { host: 'localhost:4318', origin: 'http://localhost:8081' },
  ])('still accepts a simulator, emulator or local web request with %o', async (headers) => {
    const { root } = makeApp();
    const { base } = await start(root);
    const sent = { 'content-type': 'application/json', ...headers } as Record<string, string>;
    const res = await rawPost(base, '/adjust/keep', edit, sent);
    expect(res.status).toBe(200);
    expect(readFileSync(join(root, 'src/Card.tsx'), 'utf8')).toContain('borderRadius: 99');
  });

  it('leaves Host and Origin alone when a token is required', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const res = await rawPost(base, '/adjust/keep', edit, {
      'content-type': 'application/json',
      host: 'abc.trycloudflare.com',
      'x-swipe-token': TOKEN,
    });
    expect(res.status).toBe(200);
  });
});

describe('pairing exchange', () => {
  it('rejects expired codes and rate limits repeated failures', async () => {
    const { root } = makeApp();
    let now = 0;
    const devices = createDeviceStore({ pairingTtlMs: 100, now: () => now });
    const { base } = await start(root, { token: TOKEN, devices });
    const { code } = devices.createLink();
    now = 200;
    expect((await post(base, '/pair/exchange', { code })).status).toBe(401);
    for (let i = 0; i < 4; i += 1) await post(base, '/pair/exchange', { code: 'bad' });
    const locked = await post(base, '/pair/exchange', { code: 'bad' });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeWithin(1, 61);
  });

  // Sends the headers now and the body when finish() is called.
  function heldExchange(base: string, code: string, extra: Record<string, string> = {}) {
    const body = JSON.stringify({ code });
    const req = httpRequest(`${base}/pair/exchange`, {
      method: 'POST',
      agent: false,
      headers: { 'content-type': 'application/json', 'content-length': String(body.length), ...extra },
    });
    const status = new Promise<number>((resolve, reject) => {
      req.on('response', (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
    });
    req.write(body.slice(0, 1));
    return { status, finish: () => req.end(body.slice(1)) };
  }

  const count = (statuses: number[], status: number) => statuses.filter((value) => value === status).length;

  it('counts guesses that were all opened before the first one failed', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN, devices: createDeviceStore() });
    const guesses = Array.from({ length: 20 }, (_, index) => heldExchange(base, `bad-${index}`));
    await Bun.sleep(100);
    for (const guess of guesses) guess.finish();
    const statuses = await Promise.all(guesses.map((guess) => guess.status));
    expect(count(statuses, 401)).toBe(5);
    expect(count(statuses, 429)).toBe(15);
  });

  it('pairs only one of two devices that send the same code at once', async () => {
    const { root } = makeApp();
    const devices = createDeviceStore();
    const { base } = await start(root, { token: TOKEN, devices });
    const { code } = devices.createLink();
    const both = [heldExchange(base, code), heldExchange(base, code)];
    await Bun.sleep(50);
    for (const exchange of both) exchange.finish();
    const statuses = await Promise.all(both.map((exchange) => exchange.status));
    expect(statuses.sort()).toEqual([200, 401]);
  });

  it.each(['x-forwarded-for', 'cf-connecting-ip'])('does not let %s avoid the lockout without a tunnel', async (header) => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN, devices: createDeviceStore() });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await post(base, '/pair/exchange', { code: 'bad' }, { [header]: `203.0.113.${i}` })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('rejects an oversized pairing body', async () => {
    const { root } = makeApp();
    const devices = createDeviceStore();
    const { base } = await start(root, { token: TOKEN, devices });
    const res = await fetch(`${base}/pair/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'x'.repeat(5000) }),
    });
    expect(res.status).toBe(413);
  });
});

describe('request size and text limits', () => {
  it('rejects an oversized JSON body with 413', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const res = await fetch(`${base}/adjust/inspect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-swipe-token': TOKEN },
      body: JSON.stringify({ relativeFile: 'src/Card.tsx', name: 'x'.repeat(9 * 1024 * 1024) }),
    });
    expect(res.status).toBe(413);
  });

  it('caps request text, history and adjust changes', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const headers = { 'x-swipe-token': TOKEN };
    const baseBody = {
      componentId: 'src/Card.tsx#Card',
      relativeFile: 'src/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native'],
      complaint: 'make it pop',
    };
    expect((await post(base, '/redesign', { ...baseBody, complaint: 'x'.repeat(4001) }, headers)).status).toBe(400);
    expect(
      (await post(base, '/redesign', { ...baseBody, history: [{ role: 'user', text: 'x'.repeat(4001) }] }, headers)).status,
    ).toBe(400);
    expect(
      (await post(base, '/redesign', { ...baseBody, versions: Array.from({ length: 21 }, () => ({ direction: 'd', source: 's' })) }, headers)).status,
    ).toBe(400);
    expect(
      (
        await post(
          base,
          '/adjust/keep',
          {
            relativeFile: 'src/Card.tsx',
            name: 'Card',
            signature: '',
            allowedImports: ['react-native'],
            changes: Array.from({ length: 201 }, () => ({ kind: 'style', styleName: 'card', property: 'padding', value: 1 })),
          },
          headers,
        )
      ).status,
    ).toBe(400);
  });
});

describe('path safety on writing and reading routes', () => {
  const headers = { 'x-swipe-token': TOKEN };

  it('rejects traversal and symlink escapes on every path-taking route', async () => {
    const { root, outside } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const redesign = {
      componentId: 'x',
      relativeFile: 'src/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native'],
      complaint: 'make it pop',
    };
    for (const badPath of ['../outside/secret.txt', 'src/escape.tsx', 'escape-dir/secret.txt', 'escape-dir/new.tsx']) {
      expect((await post(base, '/redesign', { ...redesign, relativeFile: badPath }, headers)).status).toBe(400);
      expect((await post(base, '/adjust/inspect', { relativeFile: badPath, name: 'Card' }, headers)).status).toBe(400);
      expect((await post(base, '/adjust/preview', { ...redesign, relativeFile: badPath, changes: [] }, headers)).status).toBe(400);
      expect((await post(base, '/adjust/keep', { ...redesign, relativeFile: badPath, changes: [] }, headers)).status).toBe(400);
      expect((await post(base, '/app/theme', { relativeFile: badPath }, headers)).status).toBe(400);
      expect(
        (
          await post(
            base,
            '/app/navigation',
            { relativeFile: badPath, name: 'RootLayout', allowedImports: ['react-native'] },
            headers,
          )
        ).status,
      ).toBe(400);
      expect((await post(base, '/delete', { relativeFile: badPath, name: 'Card' }, headers)).status).toBe(400);
    }
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret');
  });

  it.each(['.swipe-token', '.env', 'app.json', 'src/env-link.tsx'])(
    'does not return, prompt with or edit %s, which is not a source file',
    async (relativeFile) => {
      const { root } = makeApp();
      writeFileSync(join(root, '.swipe-token'), 'do-not-leak');
      writeFileSync(join(root, '.env'), 'API_KEY=do-not-leak');
      writeFileSync(join(root, 'app.json'), '{"expo":{"name":"do-not-leak"}}');
      symlinkSync(join(root, '.env'), join(root, 'src/env-link.tsx'));
      const prompts: string[] = [];
      const ask = async (prompt: string) => {
        prompts.push(prompt);
        return CARD;
      };
      const { base } = await start(root, { token: TOKEN, ask });
      const body = {
        componentId: 'x',
        relativeFile,
        name: 'Card',
        componentName: 'Promo',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'make it pop',
        changes: [],
      };
      for (const path of [
        '/redesign',
        '/adjust/inspect',
        '/adjust/preview',
        '/adjust/keep',
        '/app/theme',
        '/app/navigation',
        '/insert',
      ]) {
        const res = await post(base, path, body, headers);
        const text = await res.text();
        expect(`${path} ${res.status} ${text.includes('do-not-leak')}`).toBe(`${path} 400 false`);
      }
      expect(prompts.join('\n')).not.toContain('do-not-leak');
    },
  );

  it.each(['metro.config.js', '.storybook/preview.tsx', 'app/users+api.ts', 'src/config-link.tsx'])(
    'does not prompt with or edit %s, which tools run on the computer',
    async (relativeFile) => {
      const { root } = makeApp();
      const source = `${CARD}// do-not-send\n`;
      mkdirSync(join(root, '.storybook'));
      mkdirSync(join(root, 'app'));
      writeFileSync(join(root, 'metro.config.js'), source);
      writeFileSync(join(root, '.storybook/preview.tsx'), source);
      writeFileSync(join(root, 'app/users+api.ts'), source);
      symlinkSync(join(root, 'metro.config.js'), join(root, 'src/config-link.tsx'));
      const prompts: string[] = [];
      const ask = async (prompt: string) => {
        prompts.push(prompt);
        return CARD;
      };
      const { base } = await start(root, { token: TOKEN, ask });
      const body = {
        componentId: 'x',
        relativeFile,
        name: 'Card',
        componentName: 'Promo',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'make it pop',
        changes: [],
      };
      for (const path of [
        '/redesign',
        '/adjust/inspect',
        '/adjust/preview',
        '/adjust/keep',
        '/app/theme',
        '/app/navigation',
        '/insert',
      ]) {
        const res = await post(base, path, body, headers);
        expect({ path, status: res.status, body: await res.json() }).toEqual({
          path,
          status: 400,
          body: { error: TOOL_FILE_ERROR },
        });
      }
      expect(prompts).toEqual([]);
      expect(readFileSync(join(root, relativeFile), 'utf8')).toBe(source);
    },
  );

  it('does not add a component file in a dot folder', async () => {
    const { root } = makeApp();
    writeFileSync(join(root, 'src/Home.tsx'), HOME);
    const { base } = await start(root, { token: TOKEN });
    const res = await post(
      base,
      '/insert',
      {
        relativeFile: 'src/Home.tsx',
        name: 'Home',
        componentName: 'Promo',
        componentFile: '.storybook/Promo.tsx',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'add a promo',
      },
      headers,
    );
    expect({ status: res.status, body: await res.json() }).toEqual({
      status: 400,
      body: { error: `componentFile: ${TOOL_FILE_ERROR}` },
    });
  });

  it('does not delete a usage from a file that tools run on the computer', async () => {
    const { root } = makeApp();
    const story = HOME.replace('./Card', '../src/Card');
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, 'app/+html.tsx'), story);
    const { base } = await start(root, { token: TOKEN });
    const res = await post(base, '/delete', { relativeFile: 'src/Card.tsx', name: 'Card' }, headers);
    expect({ status: res.status, body: await res.json() }).toEqual({
      status: 400,
      body: { error: `usage: ${TOOL_FILE_ERROR}` },
    });
    expect(readFileSync(join(root, 'app/+html.tsx'), 'utf8')).toBe(story);
  });

  it('rejects a keep when the target file is swapped for an outside symlink after the job starts', async () => {
    const { root, outside } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const postRedesign = await post(
      base,
      '/redesign',
      {
        componentId: 'src/Card.tsx#Card',
        relativeFile: 'src/Card.tsx',
        name: 'Card',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'make it pop',
      },
      headers,
    );
    const { jobId } = (await postRedesign.json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: Array<{ index: number }>;
    }>(base, jobId, headers);
    rmSync(join(root, 'src/Card.tsx'));
    symlinkSync(join(outside, 'secret.txt'), join(root, 'src/Card.tsx'));
    const keep = await post(base, '/keep', { jobId, versionIndex: snapshot.versions[0].index }, headers);
    expect(keep.status).toBe(400);
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret');
  });

  it.each(['/keep', '/delete'])(
    'does not write %s through an outside link that appears during the Git check',
    async (path) => {
      const { root, outside } = makeApp();
      const outsideFile = join(outside, 'Outside.tsx');
      writeFileSync(join(root, 'src/Home.tsx'), HOME);
      const written = path === '/keep' ? 'src/Card.tsx' : 'src/Home.tsx';
      writeFileSync(outsideFile, 'outside');
      const pullRequest: PullRequestManager = {
        baseBranch: 'main',
        branch: 'swipe/test',
        checkClean: async () => {
          rmSync(join(root, written));
          symlinkSync(outsideFile, join(root, written));
          return { clean: true };
        },
        recordKeep: async () => ({ ok: false, error: 'not used' }),
      };
      const { base } = await start(root, { token: TOKEN, pullRequest });
      const component = { relativeFile: 'src/Card.tsx', name: 'Card' };
      let body: unknown = component;
      if (path === '/keep') {
        const request = {
          ...component,
          componentId: 'src/Card.tsx#Card',
          signature: '',
          allowedImports: ['react-native'],
          complaint: 'make it pop',
        };
        const { jobId } = (await (await post(base, '/redesign', request, headers)).json()) as { jobId: string };
        const snapshot = await finishedJob<{ versions: Array<{ index: number }> }>(base, jobId, headers);
        body = { jobId, versionIndex: snapshot.versions[0].index };
      }
      expect((await post(base, path, body, headers)).status).toBe(500);
      expect(readFileSync(outsideFile, 'utf8')).toBe('outside');
    },
  );

  it('rejects a keep when the target file is swapped for a link to an identical file in the project', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const { jobId } = (await (
      await post(
        base,
        '/redesign',
        {
          componentId: 'src/Card.tsx#Card',
          relativeFile: 'src/Card.tsx',
          name: 'Card',
          signature: '',
          allowedImports: ['react-native'],
          complaint: 'make it pop',
        },
        headers,
      )
    ).json()) as { jobId: string };
    const snapshot = await finishedJob<{ versions: Array<{ index: number }> }>(base, jobId, headers);
    writeFileSync(join(root, 'src/Copy.tsx'), CARD);
    rmSync(join(root, 'src/Card.tsx'));
    symlinkSync('Copy.tsx', join(root, 'src/Card.tsx'));
    const keep = await post(base, '/keep', { jobId, versionIndex: snapshot.versions[0].index }, headers);
    expect(keep.status).toBe(400);
  });

  const imageRedesign = {
    componentId: 'src/Card.tsx#Card',
    relativeFile: 'src/Card.tsx',
    name: 'Card',
    signature: '',
    allowedImports: ['react-native'],
    complaint: 'add this photo',
    addImage: true,
    image: { base64: Buffer.from('photo-bytes').toString('base64'), mimeType: 'image/jpeg' },
  };

  const askWithPhoto = async (prompt: string) => {
    const requirePath = /\.\.\/assets\/swipe-image-[0-9a-f]+\.jpg/.exec(prompt)?.[0];
    return CARD.replace("import { StyleSheet, View }", 'import { Image, StyleSheet, View }').replace(
      '<View style={styles.card} />',
      `<View style={styles.card}><Image source={require('${requirePath}')} /></View>`,
    );
  };

  it.skipIf(process.getuid?.() === 0)('removes the image again when the component cannot be written', async () => {
    const { root } = makeApp();
    const { base } = await start(root, { token: TOKEN, ask: askWithPhoto });
    const { jobId } = (await (await post(base, '/redesign', imageRedesign, headers)).json()) as { jobId: string };
    await finishedJob(base, jobId, headers);
    chmodSync(join(root, 'src'), 0o500);
    cleanup.push(() => chmodSync(join(root, 'src'), 0o700));
    const keep = await post(base, '/keep', { jobId, versionIndex: 0 }, headers);
    expect(keep.status).toBe(500);
    expect(readdirSync(join(root, 'assets'))).toEqual([]);
  });

  it('refuses to add an image when the assets folder links outside the project', async () => {
    const { root, outside } = makeApp();
    symlinkSync(outside, join(root, 'assets'));
    const { base } = await start(root, { token: TOKEN });
    const res = await post(base, '/redesign', imageRedesign, headers);
    expect(await res.json()).toEqual({ error: 'the assets folder must be inside the project root' });
    expect(res.status).toBe(400);
  });

  it('writes no image when the assets folder becomes an outside link after the job starts', async () => {
    const { root, outside } = makeApp();
    const { base } = await start(root, { token: TOKEN, ask: askWithPhoto });
    const { jobId } = (await (await post(base, '/redesign', imageRedesign, headers)).json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: Array<{ index: number }>;
    }>(base, jobId, headers);
    expect(snapshot.versions.length).toBeGreaterThan(0);
    symlinkSync(outside, join(root, 'assets'));
    const keep = await post(base, '/keep', { jobId, versionIndex: snapshot.versions[0].index }, headers);
    expect(readdirSync(outside)).toEqual(['secret.txt']);
    expect(keep.status).toBe(400);
    expect(readFileSync(join(root, 'src/Card.tsx'), 'utf8')).toBe(CARD);
  });

  it('rejects a keep when the target file is swapped for a dangling symlink pointing outside', async () => {
    const { root, outside } = makeApp();
    const { base } = await start(root, { token: TOKEN });
    const postRedesign = await post(
      base,
      '/redesign',
      {
        componentId: 'src/Card.tsx#Card',
        relativeFile: 'src/Card.tsx',
        name: 'Card',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'make it pop',
      },
      headers,
    );
    const { jobId } = (await postRedesign.json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: Array<{ index: number }>;
    }>(base, jobId, headers);
    rmSync(join(root, 'src/Card.tsx'));
    const outsideTarget = join(outside, 'created-by-keep.tsx');
    symlinkSync(outsideTarget, join(root, 'src/Card.tsx'));
    const keep = await post(base, '/keep', { jobId, versionIndex: snapshot.versions[0].index }, headers);
    expect(keep.status).toBe(400);
    expect(existsSync(outsideTarget)).toBe(false);
  });
});
