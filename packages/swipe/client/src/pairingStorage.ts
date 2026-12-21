export type StoredPairing = {
  serverUrl: string;
  token: string;
  expiresAt?: number;
  device?: string;
};

export type PairingStorageKind = 'file' | 'memory';

export type PairingStorage = {
  kind: PairingStorageKind;
  load: () => Promise<StoredPairing | null>;
  save: (pairing: StoredPairing | null) => Promise<void>;
};

export const PAIRING_FILE = 'swipe-pairing.json';

export const NO_STORAGE_WARNING =
  '[swipe] no storage module found; pairing will not survive a reload (install expo-file-system).';

export type PairingStorageDeps = {
  getNativeModule: (name: string) => unknown;
  warn?: (line: string) => void;
};

function parseRecord(text: string | null | undefined): StoredPairing | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as Partial<StoredPairing> | null;
    if (
      !parsed ||
      typeof parsed.serverUrl !== 'string' ||
      typeof parsed.token !== 'string' ||
      !parsed.serverUrl ||
      !parsed.token
    ) {
      return null;
    }
    return {
      serverUrl: parsed.serverUrl,
      token: parsed.token,
      ...(typeof parsed.expiresAt === 'number' ? { expiresAt: parsed.expiresAt } : {}),
      ...(typeof parsed.device === 'string' ? { device: parsed.device } : {}),
    };
  } catch {
    return null;
  }
}

function createMemoryPairingStorage(): PairingStorage {
  let current: StoredPairing | null = null;
  return {
    kind: 'memory',
    async load() {
      return current ? { ...current } : null;
    },
    async save(pairing) {
      current = pairing ? { ...pairing } : null;
    },
  };
}

type FileLike = {
  exists: boolean;
  create: (options?: Record<string, unknown>) => void;
  text: () => Promise<string>;
  write: (content: string) => Promise<void>;
  delete: () => Promise<void>;
};

type NativeFileSystem = {
  FileSystemFile: new (uri: string) => FileLike;
  documentDirectory: string;
};

function fileSystemAdapter(native: NativeFileSystem): PairingStorage {
  const file = () => {
    const dir = native.documentDirectory.endsWith('/')
      ? native.documentDirectory
      : `${native.documentDirectory}/`;
    return new native.FileSystemFile(`${dir}${PAIRING_FILE}`);
  };
  return {
    kind: 'file',
    async load() {
      try {
        const handle = file();
        if (!handle.exists) return null;
        return parseRecord(await handle.text());
      } catch {
        return null;
      }
    },
    async save(pairing) {
      try {
        const handle = file();
        if (!pairing) {
          if (handle.exists) await handle.delete();
          return;
        }
        if (!handle.exists) handle.create({ intermediates: true, overwrite: true });
        await handle.write(JSON.stringify(pairing));
      } catch {
        // storage failures must not break the app
      }
    },
  };
}

export function detectPairingStorage(deps: PairingStorageDeps): PairingStorage {
  const warn = deps.warn ?? ((line: string) => console.warn(line));
  const fileNative = deps.getNativeModule('FileSystem') ?? deps.getNativeModule('ExpoFileSystem');
  if (fileNative) {
    const candidate = fileNative as Partial<NativeFileSystem>;
    if (typeof candidate.FileSystemFile === 'function' && typeof candidate.documentDirectory === 'string') {
      return fileSystemAdapter(candidate as NativeFileSystem);
    }
  }
  warn(NO_STORAGE_WARNING);
  return createMemoryPairingStorage();
}

export function createDefaultPairingStorage(): PairingStorage {
  return detectPairingStorage({
    getNativeModule: (name) => {
      try {
        const rn = require('react-native') as {
          NativeModules?: Record<string, unknown>;
          TurboModuleRegistry?: { get?: (moduleName: string) => unknown };
        };
        const expoModules = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
        if (expoModules?.[name]) return expoModules[name];
        const fromNativeModules = rn.NativeModules?.[name];
        if (fromNativeModules) return fromNativeModules;
        return rn.TurboModuleRegistry?.get?.(name) ?? undefined;
      } catch {
        return undefined;
      }
    },
  });
}

export { createMemoryPairingStorage };
