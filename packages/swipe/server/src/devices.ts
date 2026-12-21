import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const DEFAULT_PAIRING_TTL_MS = 10 * 60_000;
export const DEVICE_TTL_MS = 24 * 60 * 60_000;

export type DeviceLink = {
  code: string;
  metroSecret: string;
  expiresAt: number;
};

export type Device = {
  id: number;
  label: string;
  token: string;
  metroSecret: string;
  expiresAt: number;
};

export type PublicDevice = {
  id: number;
  label: string;
  expiresAt: number;
};

export type MetroSecretOwner =
  | { kind: 'link'; code: string; expiresAt: number }
  | { kind: 'device'; id: number; label: string; expiresAt: number };

export type DeviceStore = {
  createLink: () => DeviceLink;
  redeem: (code: string) => Device | null;
  authenticate: (token: string | undefined) => Device | null;
  secretForMetro: (secret: string) => MetroSecretOwner | null;
  revoke: (id: number) => PublicDevice | null;
  revokeAll: () => number;
  list: () => PublicDevice[];
  expiresAt: () => number | null;
  onSecretRevoked: (listener: (secret: string) => void) => () => void;
};

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function matches(expectedHash: Buffer, value: string): boolean {
  return timingSafeEqual(expectedHash, digest(value));
}

type StoredDevice = {
  id: number;
  label: string;
  tokenHash: Buffer;
  metroSecret: string;
  metroSecretHash: Buffer;
  expiresAt: number;
};

export function createDeviceStore(options: {
  ttlMs?: number;
  pairingTtlMs?: number;
  now?: () => number;
  label?: string;
  randomCode?: () => string;
  randomToken?: () => string;
  randomSecret?: () => string;
} = {}): DeviceStore {
  const ttlMs = options.ttlMs ?? DEVICE_TTL_MS;
  const pairingTtlMs = options.pairingTtlMs ?? DEFAULT_PAIRING_TTL_MS;
  const now = options.now ?? Date.now;
  const randomCode = options.randomCode ?? (() => randomBytes(16).toString('base64url'));
  const randomToken = options.randomToken ?? (() => randomBytes(24).toString('hex'));
  const randomSecret = options.randomSecret ?? (() => randomBytes(24).toString('base64url'));

  let activeLink: {
    code: string;
    codeHash: Buffer;
    metroSecret: string;
    metroSecretHash: Buffer;
    expiresAt: number;
  } | null = null;
  const devices: StoredDevice[] = [];
  const revocationListeners = new Set<(secret: string) => void>();
  let nextId = 1;

  const notifyRevoked = (secrets: Iterable<string>) => {
    for (const secret of secrets) {
      for (const listener of [...revocationListeners]) listener(secret);
    }
  };

  const prune = () => {
    const current = now();
    if (activeLink && current > activeLink.expiresAt) {
      notifyRevoked([activeLink.metroSecret]);
      activeLink = null;
    }
    for (let index = devices.length - 1; index >= 0; index -= 1) {
      if (current > devices[index].expiresAt) {
        notifyRevoked([devices[index].metroSecret]);
        devices.splice(index, 1);
      }
    }
  };

  const labelFor = (id: number): string => {
    const base = options.label?.trim();
    if (!base) return `device-${id}`;
    return id === 1 ? base : `${base}-${id}`;
  };

  const publicDevice = (device: StoredDevice): PublicDevice => ({
    id: device.id,
    label: device.label,
    expiresAt: device.expiresAt,
  });

  return {
    createLink() {
      prune();
      if (activeLink) notifyRevoked([activeLink.metroSecret]);
      const code = randomCode();
      const metroSecret = randomSecret();
      const expiresAt = now() + pairingTtlMs;
      activeLink = {
        code,
        codeHash: digest(code),
        metroSecret,
        metroSecretHash: digest(metroSecret),
        expiresAt,
      };
      return { code, metroSecret, expiresAt };
    },
    redeem(code: string) {
      prune();
      if (!activeLink) return null;
      if (!matches(activeLink.codeHash, code)) return null;
      const link = activeLink;
      activeLink = null;
      const id = nextId;
      nextId += 1;
      const token = randomToken();
      const expiresAt = now() + ttlMs;
      devices.push({
        id,
        label: labelFor(id),
        tokenHash: digest(token),
        metroSecret: link.metroSecret,
        metroSecretHash: link.metroSecretHash,
        expiresAt,
      });
      return {
        id,
        label: labelFor(id),
        token,
        metroSecret: link.metroSecret,
        expiresAt,
      };
    },
    authenticate(token) {
      prune();
      if (!token) return null;
      const provided = digest(token);
      for (const device of devices) {
        if (timingSafeEqual(device.tokenHash, provided)) {
          return {
            id: device.id,
            label: device.label,
            token,
            metroSecret: device.metroSecret,
            expiresAt: device.expiresAt,
          };
        }
      }
      return null;
    },
    secretForMetro(secret) {
      prune();
      if (!secret) return null;
      const provided = digest(secret);
      if (activeLink && timingSafeEqual(activeLink.metroSecretHash, provided)) {
        return { kind: 'link', code: activeLink.code, expiresAt: activeLink.expiresAt };
      }
      for (const device of devices) {
        if (timingSafeEqual(device.metroSecretHash, provided)) {
          return { kind: 'device', id: device.id, label: device.label, expiresAt: device.expiresAt };
        }
      }
      return null;
    },
    revoke(id) {
      prune();
      const index = devices.findIndex((device) => device.id === id);
      if (index === -1) return null;
      const [removed] = devices.splice(index, 1);
      notifyRevoked([removed.metroSecret]);
      return publicDevice(removed);
    },
    revokeAll() {
      prune();
      const count = devices.length;
      const revoked = [
        ...(activeLink ? [activeLink.metroSecret] : []),
        ...devices.map((device) => device.metroSecret),
      ];
      devices.length = 0;
      activeLink = null;
      notifyRevoked(revoked);
      return count;
    },
    list() {
      prune();
      return devices.map(publicDevice);
    },
    expiresAt() {
      prune();
      return activeLink ? activeLink.expiresAt : null;
    },
    onSecretRevoked(listener) {
      revocationListeners.add(listener);
      return () => {
        revocationListeners.delete(listener);
      };
    },
  };
}
