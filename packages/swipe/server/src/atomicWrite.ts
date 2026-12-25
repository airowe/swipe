import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { chmod, lstat, readlink, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export type AtomicWriteFs = {
  writeFile: (path: string, data: string | Uint8Array, encoding?: BufferEncoding) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  unlink: (path: string) => Promise<void>;
  lstat?: (path: string) => Promise<Stats>;
  readlink?: (path: string) => Promise<string>;
  chmod?: (path: string, mode: number) => Promise<void>;
};

const nodeFs: AtomicWriteFs = {
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  rename: (from, to) => rename(from, to),
  unlink: (path) => unlink(path),
  lstat: (path) => lstat(path),
  readlink: (path) => readlink(path),
  chmod: (path, mode) => chmod(path, mode),
};

const MAX_SYMLINK_DEPTH = 40;

async function resolveWriteTarget(
  target: string,
  deps: AtomicWriteFs,
): Promise<{ path: string; mode: number | null }> {
  const lstatPath = deps.lstat ?? nodeFs.lstat!;
  const readLink = deps.readlink ?? nodeFs.readlink!;
  let current = resolve(target);
  for (let depth = 0; ; depth += 1) {
    let stats: Stats;
    try {
      stats = await lstatPath(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { path: current, mode: null };
      throw error;
    }
    if (!stats.isSymbolicLink()) return { path: current, mode: stats.mode & 0o777 };
    if (depth >= MAX_SYMLINK_DEPTH) {
      throw new Error(`too many levels of symbolic links: ${target}`);
    }
    const destination = await readLink(current);
    current = resolve(dirname(current), destination);
  }
}

async function requireNoLink(target: string, deps: AtomicWriteFs): Promise<void> {
  const stats = await (deps.lstat ?? nodeFs.lstat!)(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (stats?.isSymbolicLink()) throw new Error('the file was replaced by a link');
}

// For a path that resolveInsideRoot already followed to its real file: a link
// found there now appeared after that check and may lead out of the project.
export async function writeResolvedFile(
  target: string,
  data: string | Uint8Array,
  deps: AtomicWriteFs = nodeFs,
): Promise<void> {
  await requireNoLink(target, deps);
  await writeFileAtomic(target, data, deps);
}

// Writes through a temp file in the target's folder and renames it into place,
// so a crash mid-write leaves the original file intact rather than truncated.
// Symlinks are followed to their final target so the link and the target's
// permissions are kept.
export async function writeFileAtomic(
  target: string,
  data: string | Uint8Array,
  deps: AtomicWriteFs = nodeFs,
): Promise<void> {
  const { path: writeTarget, mode } = await resolveWriteTarget(target, deps);
  const temp = `${writeTarget}.swipe-tmp-${randomUUID()}`;
  try {
    await deps.writeFile(temp, data, typeof data === 'string' ? 'utf8' : undefined);
    if (mode !== null) await (deps.chmod ?? nodeFs.chmod!)(temp, mode);
    await deps.rename(temp, writeTarget);
  } catch (error) {
    await deps.unlink(temp).catch(() => {});
    throw error;
  }
}
