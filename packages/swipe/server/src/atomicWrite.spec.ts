import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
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
      chmod: async () => {},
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

  it('writes through a relative symlink, keeps the link and the target mode', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'sub'));
    const target = join(dir, 'sub', 'Card.tsx');
    const link = join(dir, 'Card.tsx');
    writeFileSync(target, 'old', 'utf8');
    chmodSync(target, 0o600);
    symlinkSync('sub/Card.tsx', link);

    await writeFileAtomic(link, 'new\n');

    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe('sub/Card.tsx');
    expect(readFileSync(target, 'utf8')).toBe('new\n');
    expect(statSync(target).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).sort()).toEqual(['Card.tsx', 'sub']);
    expect(readdirSync(join(dir, 'sub'))).toEqual(['Card.tsx']);
  });

  it('writes through a chain of symlinks and keeps every link', async () => {
    const dir = tempDir();
    const target = join(dir, 'Card.tsx');
    const middle = join(dir, 'Middle.tsx');
    const first = join(dir, 'First.tsx');
    writeFileSync(target, 'old', 'utf8');
    chmodSync(target, 0o640);
    symlinkSync('Card.tsx', middle);
    symlinkSync('Middle.tsx', first);

    await writeFileAtomic(first, 'new\n');

    expect(lstatSync(first).isSymbolicLink()).toBe(true);
    expect(lstatSync(middle).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('new\n');
    expect(statSync(target).mode & 0o777).toBe(0o640);
    expect(readdirSync(dir).sort()).toEqual(['Card.tsx', 'First.tsx', 'Middle.tsx']);
  });

  it('writes nothing when the target cannot be inspected', async () => {
    const written: string[] = [];
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const deps: AtomicWriteFs = {
      lstat: () => Promise.reject(denied),
      writeFile: async (path) => void written.push(path),
      rename: async () => {},
      unlink: async () => {},
    };
    await expect(writeFileAtomic('/app/Card.tsx', 'new', deps)).rejects.toBe(denied);
    expect(written).toEqual([]);
  });

  it('writes to the destination of a dangling symlink and keeps the link', async () => {
    const dir = tempDir();
    const link = join(dir, 'Card.tsx');
    symlinkSync('Missing.tsx', link);

    await writeFileAtomic(link, 'new\n');

    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe('Missing.tsx');
    expect(readFileSync(join(dir, 'Missing.tsx'), 'utf8')).toBe('new\n');
    expect(readdirSync(dir).sort()).toEqual(['Card.tsx', 'Missing.tsx']);
  });

  it('writes through a symlink that points outside the app folder', async () => {
    const base = tempDir();
    const app = join(base, 'app');
    const outside = join(base, 'outside');
    mkdirSync(app);
    mkdirSync(outside);
    const target = join(outside, 'Card.tsx');
    const link = join(app, 'Card.tsx');
    writeFileSync(target, 'old', 'utf8');
    chmodSync(target, 0o644);
    symlinkSync('../outside/Card.tsx', link);

    await writeFileAtomic(link, 'new\n');

    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('new\n');
    expect(statSync(target).mode & 0o777).toBe(0o644);
    expect(readdirSync(app)).toEqual(['Card.tsx']);
    expect(readdirSync(outside)).toEqual(['Card.tsx']);
  });
});
