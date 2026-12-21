import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { writeFileAtomic, type AtomicWriteFs } from './atomicWrite';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-atomic-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('writeFileAtomic', () => {
  it('writes the content through a temp file in the same folder and leaves no temp behind', async () => {
    const dir = tempDir();
    const target = join(dir, 'Card.tsx');
    writeFileSync(target, 'old', 'utf8');

    await writeFileAtomic(target, 'new\n');

    expect(readFileSync(target, 'utf8')).toBe('new\n');
    expect(readdirSync(dir)).toEqual(['Card.tsx']);
  });

  it('leaves the original file intact and removes the temp when the rename fails', async () => {
    const dir = tempDir();
    const target = join(dir, 'Card.tsx');
    writeFileSync(target, 'old', 'utf8');
    const written: string[] = [];
    const unlinked: string[] = [];
    const failingFs: AtomicWriteFs = {
      writeFile: async (path) => {
        written.push(path);
      },
      rename: async () => {
        throw new Error('simulated crash before rename');
      },
      unlink: async (path) => {
        unlinked.push(path);
      },
    };

    await expect(writeFileAtomic(target, 'new\n', failingFs)).rejects.toThrow(/simulated crash/);

    expect(readFileSync(target, 'utf8')).toBe('old');
    expect(written).toHaveLength(1);
    expect(written[0].startsWith(`${target}.swipe-tmp-`)).toBe(true);
    expect(unlinked).toEqual(written);
  });

  it('never renames when writing the temp fails', async () => {
    const dir = tempDir();
    const target = join(dir, 'Card.tsx');
    writeFileSync(target, 'old', 'utf8');
    let renamed = false;
    const failingFs: AtomicWriteFs = {
      writeFile: async () => {
        throw new Error('disk full');
      },
      rename: async () => {
        renamed = true;
      },
      unlink: async () => {},
    };

    await expect(writeFileAtomic(target, 'new\n', failingFs)).rejects.toThrow(/disk full/);
    expect(renamed).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('old');
  });

  it('writes binary data unchanged', async () => {
    const dir = tempDir();
    const target = join(dir, 'image.jpg');
    const bytes = new Uint8Array([0xff, 0xd8, 0x00, 0x01]);

    await writeFileAtomic(target, bytes);

    expect(new Uint8Array(readFileSync(target))).toEqual(bytes);
  });
});
