import { describe, expect, it } from 'bun:test';
import {
  PAIRING_FILE,
  createMemoryPairingStorage,
  detectPairingStorage,
  type PairingStorage,
} from './pairingStorage';

function fakeFileSystem() {
  const files = new Map<string, string>();
  class FileSystemFile {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return files.has(this.uri);
    }
    create() {
      files.set(this.uri, '');
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    async write(content: string) {
      files.set(this.uri, content);
    }
    async delete() {
      files.delete(this.uri);
    }
  }
  return {
    files,
    native: { FileSystemFile, documentDirectory: 'file:///documents/' },
  };
}

const RECORD = { serverUrl: 'https://abc.trycloudflare.com', token: 't'.repeat(48), expiresAt: 123 };

describe('detectPairingStorage', () => {
  it('uses the expo-file-system native module when present', async () => {
    const fs = fakeFileSystem();
    const storage = detectPairingStorage({
      getNativeModule: (name) => (name === 'FileSystem' ? fs.native : undefined),
      warn: () => {},
    });
    expect(storage.kind).toBe('file');
    await storage.save(RECORD);
    expect(fs.files.get(`file:///documents/${PAIRING_FILE}`)).toContain(RECORD.token);
    expect(await storage.load()).toEqual(RECORD);
    await storage.save(null);
    expect(await storage.load()).toBeNull();
  });

  it('survives corrupt stored data', async () => {
    const fs = fakeFileSystem();
    fs.files.set(`file:///documents/${PAIRING_FILE}`, '{not json');
    const storage = detectPairingStorage({
      getNativeModule: () => fs.native,
      warn: () => {},
    });
    expect(await storage.load()).toBeNull();
  });

  it('falls back to in-memory storage with one clear warning line', async () => {
    const warnings: string[] = [];
    const storage = detectPairingStorage({
      getNativeModule: () => undefined,
      warn: (line) => warnings.push(line),
    });
    expect(storage.kind).toBe('memory');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('pairing will not survive a reload');
    expect(warnings[0]).not.toContain('\n');
    await storage.save(RECORD);
    expect(await storage.load()).toEqual(RECORD);
    await storage.save(null);
    expect(await storage.load()).toBeNull();
  });

  it('exposes a memory storage for tests', async () => {
    const storage: PairingStorage = createMemoryPairingStorage();
    expect(await storage.load()).toBeNull();
    await storage.save(RECORD);
    expect(await storage.load()).toEqual(RECORD);
  });
});
