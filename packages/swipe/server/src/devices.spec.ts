import { describe, expect, it } from 'bun:test';
import { createDeviceStore, DEVICE_TTL_MS, DEFAULT_PAIRING_TTL_MS } from './devices';

describe('DeviceStore', () => {
  it('issues a single-use pairing link bound to a metro secret and redeems it for a device', () => {
    let now = 1_000;
    const store = createDeviceStore({ now: () => now });
    const link = store.createLink();
    expect(link.code.length).toBeGreaterThanOrEqual(20);
    expect(link.metroSecret.length).toBeGreaterThanOrEqual(32);
    expect(link.expiresAt).toBe(now + DEFAULT_PAIRING_TTL_MS);
    expect(store.secretForMetro(link.metroSecret)).toEqual({
      kind: 'link',
      code: link.code,
      expiresAt: link.expiresAt,
    });

    expect(store.redeem('wrong')).toBeNull();
    const device = store.redeem(link.code);
    expect(device).not.toBeNull();
    if (!device) return;
    expect(device.id).toBe(1);
    expect(device.label).toBe('device-1');
    expect(device.token.length).toBeGreaterThanOrEqual(48);
    expect(device.expiresAt).toBe(now + DEVICE_TTL_MS);
    expect(device.metroSecret).toBe(link.metroSecret);

    expect(store.redeem(link.code)).toBeNull();
    expect(store.secretForMetro(link.metroSecret)).toEqual({
      kind: 'device',
      id: 1,
      label: 'device-1',
      expiresAt: device.expiresAt,
    });
    expect(store.authenticate(device.token)?.label).toBe('device-1');
    expect(store.authenticate('wrong')).toBeNull();
    expect(store.authenticate(undefined)).toBeNull();
  });

  it('expires pairing links and device credentials', () => {
    let now = 0;
    const store = createDeviceStore({ now: () => now, ttlMs: 100, pairingTtlMs: 50 });
    const link = store.createLink();
    now = 51;
    expect(store.secretForMetro(link.metroSecret)).toBeNull();
    expect(store.redeem(link.code)).toBeNull();

    const fresh = store.createLink();
    const device = store.redeem(fresh.code);
    expect(device).not.toBeNull();
    now = 200;
    expect(store.authenticate(device!.token)).toBeNull();
    expect(store.secretForMetro(fresh.metroSecret)).toBeNull();
    expect(store.list()).toEqual([]);
  });

  it('replaces an unredeemed link without disturbing paired devices', () => {
    const store = createDeviceStore({ now: () => 0 });
    const first = store.createLink();
    const device = store.redeem(first.code)!;
    const second = store.createLink();
    expect(store.secretForMetro(first.metroSecret)?.kind).toBe('device');
    expect(store.secretForMetro(second.metroSecret)).toEqual({
      kind: 'link',
      code: second.code,
      expiresAt: second.expiresAt,
    });
    const third = store.createLink();
    expect(store.secretForMetro(second.metroSecret)).toBeNull();
    expect(store.redeem(second.code)).toBeNull();
    expect(store.redeem(third.code)?.id).toBe(2);
    expect(store.authenticate(device.token)?.id).toBe(1);
  });

  it('gives every paired device its own token, label and metro secret', () => {
    const store = createDeviceStore({ now: () => 0, label: 'Designer' });
    const a = store.redeem(store.createLink().code)!;
    const b = store.redeem(store.createLink().code)!;
    expect(a.token).not.toBe(b.token);
    expect(a.metroSecret).not.toBe(b.metroSecret);
    expect(a.label).toBe('Designer');
    expect(b.label).toBe('Designer-2');
    expect(store.authenticate(a.token)?.id).toBe(a.id);
    expect(store.authenticate(b.token)?.id).toBe(b.id);
    expect(store.list().map((device) => device.id)).toEqual([1, 2]);
  });

  it('revokes one device or all devices and invalidates their tokens and metro secrets', () => {
    const store = createDeviceStore({ now: () => 0 });
    const linkA = store.createLink();
    const a = store.redeem(linkA.code)!;
    const linkB = store.createLink();
    const b = store.redeem(linkB.code)!;
    const pending = store.createLink();

    expect(store.revoke(99)).toBeNull();
    expect(store.revoke(a.id)?.label).toBe('device-1');
    expect(store.authenticate(a.token)).toBeNull();
    expect(store.secretForMetro(a.metroSecret)).toBeNull();
    expect(store.authenticate(b.token)?.id).toBe(b.id);

    expect(store.revokeAll()).toBe(1);
    expect(store.authenticate(b.token)).toBeNull();
    expect(store.secretForMetro(b.metroSecret)).toBeNull();
    expect(store.secretForMetro(pending.metroSecret)).toBeNull();
    expect(store.list()).toEqual([]);
  });

  it('notifies listeners when metro secrets stop being valid', () => {
    const store = createDeviceStore({ now: () => 0 });
    const revoked: string[] = [];
    const unsubscribe = store.onSecretRevoked((secret) => revoked.push(secret));
    const linkA = store.createLink();
    const a = store.redeem(linkA.code)!;
    const linkB = store.createLink();
    const b = store.redeem(linkB.code)!;
    const pending = store.createLink();

    store.revoke(a.id);
    expect(revoked).toEqual([a.metroSecret]);

    const replacement = store.createLink();
    expect(revoked).toEqual([a.metroSecret, pending.metroSecret]);

    store.revokeAll();
    expect(revoked).toEqual([
      a.metroSecret,
      pending.metroSecret,
      replacement.metroSecret,
      b.metroSecret,
    ]);

    unsubscribe();
    store.revokeAll();
    expect(revoked).toHaveLength(4);
  });

  it('reports the active link expiry', () => {
    let now = 0;
    const store = createDeviceStore({ now: () => now, pairingTtlMs: 500 });
    expect(store.expiresAt()).toBeNull();
    store.createLink();
    expect(store.expiresAt()).toBe(500);
    now = 501;
    expect(store.expiresAt()).toBeNull();
  });
});
