import { dirname, join } from 'node:path';

export type RollbackFs = {
  writeFile: (path: string, content: string) => void | Promise<void>;
  removeFile: (path: string) => void | Promise<void>;
  // Returns null only when the file does not exist; throws when it exists but cannot be read.
  readFile: (path: string) => string | null;
};

export type FileWrite = { path: string; content: string };

export type WriteFilesResult =
  | { ok: true }
  | { ok: false; index: number; error: string; rollbackErrors: string[] };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Writes files in order. Every target is read first, so a failure partway
// through can put each overwritten file back and remove each file it created.
export async function writeFilesWithRollback(
  files: readonly FileWrite[],
  fs: RollbackFs,
): Promise<WriteFilesResult> {
  const previous: Array<string | null> = [];
  for (const [index, file] of files.entries()) {
    try {
      previous.push(fs.readFile(file.path));
    } catch (error) {
      return { ok: false, index, error: `could not read the existing file: ${message(error)}`, rollbackErrors: [] };
    }
  }

  for (const [index, file] of files.entries()) {
    try {
      await fs.writeFile(file.path, file.content);
    } catch (error) {
      const rollbackErrors = await undo(files.slice(0, index + 1), previous, fs);
      return { ok: false, index, error: message(error), rollbackErrors };
    }
  }
  return { ok: true };
}

async function undo(
  touched: readonly FileWrite[],
  previous: ReadonlyArray<string | null>,
  fs: RollbackFs,
): Promise<string[]> {
  const errors: string[] = [];
  for (let index = touched.length - 1; index >= 0; index -= 1) {
    const { path } = touched[index];
    const original = previous[index];
    try {
      if (original === null) await fs.removeFile(path);
      else await fs.writeFile(path, original);
    } catch (error) {
      errors.push(`${path}: ${message(error)}`);
    }
  }
  return errors;
}

export type ProjectWriteDeps = RollbackFs & {
  mkdir: (path: string) => void;
  resolveTarget?: (root: string, relativeFile: string) => Promise<string | null>;
};

export type ProjectWriteFailure =
  | { kind: 'outside'; relativeFile: string }
  | { kind: 'write'; relativeFile: string; error: string };

// Resolves every file inside dir, then writes them all or none: a failed write
// restores overwritten files and removes the ones it created.
export async function writeProjectFiles(
  dir: string,
  files: ReadonlyArray<{ relativeFile: string; source: string }>,
  deps: ProjectWriteDeps,
): Promise<ProjectWriteFailure | null> {
  const resolveTarget = deps.resolveTarget ?? (async (root: string, file: string) => join(root, file));
  const writes: FileWrite[] = [];
  for (const file of files) {
    const target = await resolveTarget(dir, file.relativeFile);
    if (target === null) return { kind: 'outside', relativeFile: file.relativeFile };
    writes.push({ path: target, content: file.source });
  }
  const result = await writeFilesWithRollback(writes, {
    readFile: deps.readFile,
    removeFile: deps.removeFile,
    writeFile: async (path, content) => {
      deps.mkdir(dirname(path));
      await deps.writeFile(path, content);
    },
  });
  if (result.ok) return null;
  const undo = result.rollbackErrors.length > 0 ? `. Could not undo: ${result.rollbackErrors.join('; ')}` : '';
  return { kind: 'write', relativeFile: files[result.index].relativeFile, error: `${result.error}${undo}` };
}
