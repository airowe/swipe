import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createSwipeServer } from './server';
import { createDeviceStore } from './devices';
import type { KeepRecordInput, PullRequestManager } from './prMode';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

const CARD = `import { StyleSheet, View } from 'react-native';

export function Card() {
  return <View style={styles.card} />;
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF' },
});
`;

function makeApp() {
  const base = mkdtempSync(join(tmpdir(), 'swipe-devices-'));
  cleanup.push(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'app');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/Card.tsx'), CARD);
  return root;
}

async function start(
  root: string,
  extra: Omit<Parameters<typeof createSwipeServer>[0], 'root' | 'ask'>,
) {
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

describe('multiple paired devices', () => {
  it('exchanges single-use codes for separate device tokens and logs each pairing', async () => {
    const root = makeApp();
    const devices = createDeviceStore({ now: () => 0, label: 'Ava' });
    const first = devices.createLink();
    const second = devices.createLink();
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    };
    try {
      const { base } = await start(root, { token: 'a'.repeat(48), devices });
      const one = await post(base, '/pair/exchange', { code: first.code });
      expect(one.status).toBe(401);
      const pairedA = await post(base, '/pair/exchange', { code: second.code });
      expect(pairedA.status).toBe(200);
      const bodyA = (await pairedA.json()) as { token: string; device: string; expiresAt: number };
      expect(bodyA.device).toBe('Ava');
      expect(bodyA.token).not.toBe('a'.repeat(48));
      expect(bodyA.expiresAt).toBeGreaterThan(0);

      const reuse = await post(base, '/pair/exchange', { code: second.code });
      expect(reuse.status).toBe(401);

      const third = devices.createLink();
      const pairedB = await post(base, '/pair/exchange', { code: third.code });
      expect(pairedB.status).toBe(200);
      const bodyB = (await pairedB.json()) as { token: string; device: string };
      expect(bodyB.device).toBe('Ava-2');
      expect(bodyB.token).not.toBe(bodyA.token);

      expect(logs.some((line) => line.includes('[swipe] paired a device: 1 (Ava)'))).toBe(true);
      expect(logs.some((line) => line.includes('[swipe] paired a device: 2 (Ava-2)'))).toBe(true);
      expect(logs.join('\n')).not.toContain(bodyA.token);
    } finally {
      console.log = original;
    }
  });

  it('accepts device tokens and the global token, and rejects revoked devices', async () => {
    const root = makeApp();
    const devices = createDeviceStore({ now: () => 0 });
    const link = devices.createLink();
    const device = devices.redeem(link.code)!;
    const { base } = await start(root, { token: 'a'.repeat(48), devices });
    const withDevice = await fetch(`${base}/health`, {
      headers: { 'x-swipe-token': device.token },
    });
    expect(withDevice.status).toBe(200);
    const withGlobal = await fetch(`${base}/health`, {
      headers: { 'x-swipe-token': 'a'.repeat(48) },
    });
    expect(withGlobal.status).toBe(200);
    devices.revoke(device.id);
    const revoked = await fetch(`${base}/health`, {
      headers: { 'x-swipe-token': device.token },
    });
    expect(revoked.status).toBe(401);
  });

  it('requires a device token when there is no global token', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const device = devices.redeem(devices.createLink().code)!;
    const { base } = await start(makeApp(), { devices });
    expect((await fetch(`${base}/health`)).status).toBe(401);
    expect((await fetch(`${base}/health`, { headers: { 'x-swipe-token': 'wrong' } })).status).toBe(401);
    expect((await fetch(`${base}/health`, { headers: { 'x-swipe-token': device.token } })).status).toBe(200);
  });

  it('counts wrong codes towards the lockout and starts again after a correct one', async () => {
    const devices = createDeviceStore({ now: () => 0 });
    const allowedFailures = 5;
    const { base } = await start(makeApp(), { devices });
    const statusOf = async (code: string) => (await post(base, '/pair/exchange', { code })).status;
    for (let i = 0; i < allowedFailures - 1; i += 1) expect(await statusOf('wrong')).toBe(401);
    expect(await statusOf(devices.createLink().code)).toBe(200);
    for (let i = 0; i < allowedFailures; i += 1) expect(await statusOf('wrong')).toBe(401);
    expect(await statusOf(devices.createLink().code)).toBe(429);
  });

  it('passes the paired device label to pull request keeps', async () => {
    const root = makeApp();
    const devices = createDeviceStore({ now: () => 0 });
    const link = devices.createLink();
    const device = devices.redeem(link.code)!;
    const recorded: KeepRecordInput[] = [];
    const manager: PullRequestManager = {
      baseBranch: 'main',
      branch: 'swipe/2026-12-20-abc',
      checkClean: async () => ({ clean: true }),
      recordKeep: async (input) => {
        recorded.push(input);
        return { ok: true, number: 12, url: 'https://github.com/acme/app/pull/12', branch: 'swipe/2026-12-20-abc' };
      },
    };
    const { base } = await start(root, { token: 'a'.repeat(48), devices, pullRequest: manager });
    const started = await post(
      base,
      '/redesign',
      {
        componentId: 'Card',
        relativeFile: 'src/Card.tsx',
        name: 'Card',
        signature: '',
        allowedImports: [],
        complaint: 'Make it warmer',
      },
      { 'x-swipe-token': device.token },
    );
    expect(started.status).toBe(200);
    const { jobId } = (await started.json()) as { jobId: string };
    let snapshot: { done?: boolean } = {};
    while (!snapshot.done) {
      const polled = await fetch(`${base}/jobs/${jobId}?since=0`, {
        headers: { 'x-swipe-token': device.token },
      });
      snapshot = (await polled.json()) as { done?: boolean };
    }
    const kept = await post(
      base,
      '/keep',
      { jobId, versionIndex: 0 },
      { 'x-swipe-token': device.token },
    );
    expect(kept.status).toBe(200);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].device).toBe('device-1');
  });
});

describe('revoking a device while it has requests open', () => {
  const REDESIGN = {
    componentId: 'Card',
    relativeFile: 'src/Card.tsx',
    name: 'Card',
    signature: '',
    allowedImports: [],
    complaint: 'Make it warmer',
  };

  async function pairedServer(ask: (direction: string) => Promise<string>, pollTimeoutMs = 60_000) {
    const root = makeApp();
    const devices = createDeviceStore();
    const device = devices.redeem(devices.createLink().code)!;
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { base } = await start(root, { devices, pollTimeoutMs, ask: (_prompt, direction) => ask(direction) });
    const file = join(root, 'src/Card.tsx');
    const card = () => readFileSync(file, 'utf8');
    return { base, devices, device, file, card, headers: { 'x-swipe-token': device.token } };
  }

  it('ends an open long poll at once', async () => {
    const { base, devices, device, headers } = await pairedServer(() => new Promise(() => {}));
    const { jobId } = (await (await post(base, '/redesign', REDESIGN, headers)).json()) as { jobId: string };
    const poll = fetch(`${base}/jobs/${jobId}?since=0`, { headers });
    expect((await fetch(`${base}/health`, { headers })).status).toBe(200);
    devices.revoke(device.id);
    const response = await poll;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });

  it('does not write a style edit whose model reply arrives afterwards', async () => {
    const asked = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<string>();
    const { base, devices, device, file, card, headers } = await pairedServer(() => {
      asked.resolve();
      return reply.promise;
    });
    const source = CARD.replace("'#FFFFFF'", 'brand').replace('\nexport', "\nconst brand = '#FFFFFF';\n\nexport");
    writeFileSync(file, source);
    const keep = post(
      base,
      '/adjust/keep',
      {
        relativeFile: 'src/Card.tsx',
        name: 'Card',
        signature: '',
        allowedImports: ['react-native'],
        changes: [{ kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FF5A1F' }],
      },
      headers,
    );
    await asked.promise;
    devices.revoke(device.id);
    reply.resolve(source.replace('backgroundColor: brand', "backgroundColor: '#FF5A1F'"));
    expect((await keep).status).toBe(401);
    await Bun.sleep(50);
    expect(card()).toBe(source);
  });

  it('does not act on a request whose body arrives afterwards', async () => {
    const { base, devices, device, card, headers } = await pairedServer(() =>
      Promise.resolve(CARD.replace('#FFFFFF', '#FF5A1F')),
    );
    const { jobId } = (await (await post(base, '/redesign', REDESIGN, headers)).json()) as { jobId: string };
    while (!((await (await fetch(`${base}/jobs/${jobId}?since=4`, { headers })).json()) as { done: boolean }).done);
    const answered = Promise.withResolvers<number>();
    const request = httpRequest(`${base}/keep`, { method: 'POST', headers }, (res) => {
      res.resume();
      answered.resolve(res.statusCode ?? 0);
    });
    request.on('error', () => answered.resolve(0));
    const body = JSON.stringify({ jobId, versionIndex: 0 });
    request.write(body.slice(0, 5));
    await Bun.sleep(50);
    devices.revoke(device.id);
    request.end(body.slice(5));
    expect([0, 401]).toContain(await answered.promise);
    await Bun.sleep(50);
    expect(card()).toBe(CARD);
  });
});
