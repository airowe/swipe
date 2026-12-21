import { describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectedDistFiles, expectedPackageFiles, verifyTarball } from './check-pack.mjs';

const manifest = {
  files: ['dist', 'bin', 'README.md', 'LICENSE'],
  bin: { 'expo-swipe': 'bin/expo-swipe.js' },
};

const sources = ['babel/src/index.ts', 'client/src/index.tsx', 'server/src/cli.ts', 'shared/app.ts'];

const cleanFiles = [
  'LICENSE',
  'README.md',
  'bin/expo-swipe.js',
  'dist/babel/src/index.d.ts',
  'dist/babel/src/index.js',
  'dist/client/src/index.d.ts',
  'dist/client/src/index.js',
  'dist/server/src/cli.js',
  'dist/shared/app.d.ts',
  'dist/shared/app.js',
  'package.json',
];

describe('expectedDistFiles', () => {
  it('maps each source to the compiled files its tsconfig emits', () => {
    expect(expectedDistFiles(sources)).toEqual(cleanFiles.filter((f) => f.startsWith('dist/')));
  });

  it('ignores spec files and declaration-only sources', () => {
    expect(expectedDistFiles(['client/src/foo.spec.ts', 'server/src/presets.d.ts'])).toEqual([]);
  });
});

describe('verifyTarball', () => {
  it('accepts a clean tarball', () => {
    expect(verifyTarball({ files: cleanFiles, sources, manifest }).violations).toEqual([]);
  });

  it('fails when the tarball has a compiled file with no matching source', () => {
    const files = [...cleanFiles, 'dist/server/src/doctor.js'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual([
      'compiled file without a matching source: dist/server/src/doctor.js',
    ]);
  });

  it('fails when the tarball has a declaration file with no matching source', () => {
    const files = [...cleanFiles, 'dist/client/src/ghost.d.ts'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual([
      'compiled file without a matching source: dist/client/src/ghost.d.ts',
    ]);
  });

  it('fails when a source file has no compiled file in the tarball', () => {
    const files = cleanFiles.filter((f) => f !== 'dist/server/src/cli.js');
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual([
      'missing compiled file for source server/src/cli.ts: dist/server/src/cli.js',
    ]);
  });

  it('fails when a spec file is shipped', () => {
    const files = [...cleanFiles, 'dist/server/src/cli.spec.js'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toContain('spec file in tarball: dist/server/src/cli.spec.js');
  });

  it('fails when a source map is shipped', () => {
    const files = [...cleanFiles, 'dist/server/src/cli.js.map'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual([
      'source map in tarball (no source maps are published): dist/server/src/cli.js.map',
    ]);
  });

  it('fails when a token file or .env is shipped', () => {
    const files = [...cleanFiles, 'dist/server/src/.swipe-token', 'dist/.env', 'dist/.env.local'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual([
      'token or secret file in tarball: dist/.env',
      'token or secret file in tarball: dist/.env.local',
      'token or secret file in tarball: dist/server/src/.swipe-token',
    ]);
  });

  it('fails when the tarball contains a file outside the manifest files list', () => {
    const files = [...cleanFiles, 'notes.txt', 'client/src/index.tsx'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual([
      'file outside manifest files: client/src/index.tsx',
      'file outside manifest files: notes.txt',
    ]);
  });

  it('fails when the tarball has a file outside dist that the manifest does not account for', () => {
    const files = [...cleanFiles, 'bin/stale.js'];
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual(['unexpected file in tarball: bin/stale.js']);
  });

  it('fails when a file the manifest expects is missing from the tarball', () => {
    const files = cleanFiles.filter((f) => f !== 'bin/expo-swipe.js');
    const { violations } = verifyTarball({ files, sources, manifest });
    expect(violations).toEqual(['missing file in tarball: bin/expo-swipe.js']);
  });
});

describe('expectedPackageFiles', () => {
  it('lists package.json, literal manifest files and bin targets, leaving dist to expectedDistFiles', () => {
    expect(expectedPackageFiles(manifest)).toEqual([
      'LICENSE',
      'README.md',
      'bin/expo-swipe.js',
      'package.json',
    ]);
  });
});

describe('check-pack CLI negative control', () => {
  it('fails on a stale file planted in dist when the clean step is bypassed', () => {
    const root = mkdtempSync(join(tmpdir(), 'swipe-pack-negative-'));
    try {
      const pkg = join(root, 'pkg');
      mkdirSync(join(pkg, 'dist/server/src'), { recursive: true });
      mkdirSync(join(pkg, 'server/src'), { recursive: true });
      writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({ name: 'fixture-pkg', version: '1.0.0', files: ['dist'] }),
      );
      writeFileSync(join(pkg, 'server/src/cli.ts'), 'export const cli = 1;\n');
      writeFileSync(join(pkg, 'dist/server/src/cli.js'), 'exports.cli = 1;\n');
      writeFileSync(join(pkg, 'dist/server/src/stale.js'), 'exports.stale = 1;\n');

      const script = join(import.meta.dir, 'check-pack.mjs');
      let failure;
      try {
        execFileSync('node', [script, '--package-dir', pkg, '--skip-build'], {
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeDefined();
      expect(failure.status).toBe(1);
      expect(String(failure.stderr)).toContain(
        'compiled file without a matching source: dist/server/src/stale.js',
      );

      rmSync(join(pkg, 'dist/server/src/stale.js'));
      const ok = execFileSync('node', [script, '--package-dir', pkg, '--skip-build'], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
      expect(ok).toContain('pack check passed');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails on a stale file planted outside dist when the clean step is bypassed', () => {
    const root = mkdtempSync(join(tmpdir(), 'swipe-pack-negative-outside-'));
    try {
      const pkg = join(root, 'pkg');
      mkdirSync(join(pkg, 'dist/server/src'), { recursive: true });
      mkdirSync(join(pkg, 'server/src'), { recursive: true });
      mkdirSync(join(pkg, 'bin'), { recursive: true });
      writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({
          name: 'fixture-pkg',
          version: '1.0.0',
          files: ['dist', 'bin'],
          bin: { 'fixture-pkg': 'bin/expo-swipe.js' },
        }),
      );
      writeFileSync(join(pkg, 'server/src/cli.ts'), 'export const cli = 1;\n');
      writeFileSync(join(pkg, 'dist/server/src/cli.js'), 'exports.cli = 1;\n');
      writeFileSync(join(pkg, 'bin/expo-swipe.js'), '#!/usr/bin/env node\n');
      writeFileSync(join(pkg, 'bin/stale.js'), 'exports.stale = 1;\n');

      const script = join(import.meta.dir, 'check-pack.mjs');
      let failure;
      try {
        execFileSync('node', [script, '--package-dir', pkg, '--skip-build'], {
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeDefined();
      expect(failure.status).toBe(1);
      expect(String(failure.stderr)).toContain('unexpected file in tarball: bin/stale.js');

      rmSync(join(pkg, 'bin/stale.js'));
      const ok = execFileSync('node', [script, '--package-dir', pkg, '--skip-build'], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
      expect(ok).toContain('pack check passed');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
