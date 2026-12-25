import { describe, expect, it } from 'bun:test';
import { writeFilesWithRollback, writeProjectFiles, type RollbackFs } from './writeFilesWithRollback';

function fakeFs(initial: Record<string, string> = {}, failOn: Record<string, string> = {}) {
  const files: Record<string, string> = { ...initial };
  const log: string[] = [];
  const fs: RollbackFs = {
    readFile: (path) => files[path] ?? null,
    writeFile: (path, content) => {
      log.push(`write ${path}`);
      if (path in failOn) throw new Error(failOn[path]);
      files[path] = content;
    },
    removeFile: (path) => {
      log.push(`remove ${path}`);
      delete files[path];
    },
  };
  return { fs, files, log };
}

const WRITES = [
  { path: '/app/a.ts', content: 'new a' },
  { path: '/app/b.ts', content: 'new b' },
  { path: '/app/c.ts', content: 'new c' },
];

describe('writeFilesWithRollback', () => {
  it('writes every file in order and reports success', async () => {
    const f = fakeFs();
    const result = await writeFilesWithRollback(WRITES, f.fs);
    expect(result).toEqual({ ok: true });
    expect(f.files).toEqual({ '/app/a.ts': 'new a', '/app/b.ts': 'new b', '/app/c.ts': 'new c' });
    expect(f.log).toEqual(['write /app/a.ts', 'write /app/b.ts', 'write /app/c.ts']);
  });

  it('restores overwritten files and removes new files when a later write fails', async () => {
    const f = fakeFs({ '/app/a.ts': 'old a', '/app/other.ts': 'keep' }, { '/app/c.ts': 'EACCES: permission denied' });
    const result = await writeFilesWithRollback(WRITES, f.fs);
    expect(result).toEqual({ ok: false, index: 2, error: 'EACCES: permission denied', rollbackErrors: [] });
    expect(f.files).toEqual({ '/app/a.ts': 'old a', '/app/other.ts': 'keep' });
  });

  it('undoes writes in reverse order, including the file that failed', async () => {
    const f = fakeFs({ '/app/a.ts': 'old a' }, { '/app/b.ts': 'disk full' });
    await writeFilesWithRollback(WRITES, f.fs);
    expect(f.log).toEqual(['write /app/a.ts', 'write /app/b.ts', 'remove /app/b.ts', 'write /app/a.ts']);
  });

  it('reads every target before writing anything and writes nothing when a read fails', async () => {
    const f = fakeFs();
    f.fs.readFile = (path) => {
      if (path === '/app/c.ts') throw new Error('EISDIR: illegal operation on a directory');
      return null;
    };
    const result = await writeFilesWithRollback(WRITES, f.fs);
    expect(result).toEqual({
      ok: false,
      index: 2,
      error: 'could not read the existing file: EISDIR: illegal operation on a directory',
      rollbackErrors: [],
    });
    expect(f.log).toEqual([]);
  });

  it('reports files it could not undo and keeps undoing the rest', async () => {
    const f = fakeFs({ '/app/a.ts': 'old a' }, { '/app/c.ts': 'disk full' });
    f.fs.removeFile = (path) => {
      f.log.push(`remove ${path}`);
      if (path === '/app/b.ts') throw new Error('EBUSY');
      delete f.files[path];
    };
    const result = await writeFilesWithRollback(WRITES, f.fs);
    expect(result).toEqual({
      ok: false,
      index: 2,
      error: 'disk full',
      rollbackErrors: ['/app/b.ts: EBUSY'],
    });
    expect(f.files['/app/a.ts']).toBe('old a');
  });

  it('awaits asynchronous writes and removals', async () => {
    const files: Record<string, string> = {};
    const fs: RollbackFs = {
      readFile: (path) => files[path] ?? null,
      writeFile: async (path, content) => {
        await Promise.resolve();
        if (path === '/app/c.ts') throw new Error('late failure');
        files[path] = content;
      },
      removeFile: async (path) => {
        await Promise.resolve();
        delete files[path];
      },
    };
    const result = await writeFilesWithRollback(WRITES, fs);
    expect(result.ok).toBe(false);
    expect(files).toEqual({});
  });
});

describe('writeProjectFiles', () => {
  it('writes nothing when one of the files is outside the project', async () => {
    const f = fakeFs();
    const failure = await writeProjectFiles(
      '/app',
      [
        { relativeFile: 'a.ts', source: 'new a' },
        { relativeFile: '../b.ts', source: 'new b' },
      ],
      {
        ...f.fs,
        mkdir: () => {},
        resolveTarget: async (dir, file) => (file.startsWith('..') ? null : `${dir}/${file}`),
      },
    );
    expect(failure).toEqual({ kind: 'outside', relativeFile: '../b.ts' });
    expect(f.log).toEqual([]);
  });
});
