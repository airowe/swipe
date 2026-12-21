import { randomUUID } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';

export type AtomicWriteFs = {
  writeFile: (path: string, data: string | Uint8Array, encoding?: BufferEncoding) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  unlink: (path: string) => Promise<void>;
};

const nodeFs: AtomicWriteFs = {
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  rename: (from, to) => rename(from, to),
  unlink: (path) => unlink(path),
};

// Writes through a temp file in the target's folder and renames it into place,
// so a crash mid-write leaves the original file intact rather than truncated.
export async function writeFileAtomic(
  target: string,
  data: string | Uint8Array,
  deps: AtomicWriteFs = nodeFs,
): Promise<void> {
  const temp = `${target}.swipe-tmp-${randomUUID()}`;
  try {
    await deps.writeFile(temp, data, typeof data === 'string' ? 'utf8' : undefined);
    await deps.rename(temp, target);
  } catch (error) {
    await deps.unlink(temp).catch(() => {});
    throw error;
  }
}
