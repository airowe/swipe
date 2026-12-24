import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const REPO_ROOT = resolve(import.meta.dir, '..');
const CHECKED_DIRS = ['packages/swipe', 'scripts'];
const SKIPPED = ['**/node_modules', 'packages/swipe/dist', 'packages/swipe/bin'];
const BUILD_CONFIGS = ['babel/tsconfig.json', 'server/tsconfig.json', 'client/tsconfig.build.json'];

/** @param {string} path */
function readScripts(path) {
  return JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8')).scripts;
}

/** @param {string} config */
function filesCoveredBy(config) {
  const path = join(REPO_ROOT, config);
  const { config: json, error } = ts.readConfigFile(path, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts.parseJsonConfigFileContent(json, ts.sys, resolve(path, '..')).fileNames;
}

describe('npm run typecheck', () => {
  it('covers every source, spec and script file', () => {
    const covered = new Set(['packages/swipe/tsconfig.json', 'scripts/tsconfig.json'].flatMap(filesCoveredBy));
    const files = CHECKED_DIRS.flatMap((dir) =>
      ts.sys.readDirectory(join(REPO_ROOT, dir), ['.ts', '.tsx', '.mjs'], SKIPPED.map((path) => join(REPO_ROOT, path))),
    );
    expect(files.length).toBeGreaterThan(200);
    expect(files.filter((file) => !covered.has(file)).map((file) => relative(REPO_ROOT, file))).toEqual([]);
  });

  it('runs the package, the scripts and every config the published build uses', () => {
    expect(readScripts('package.json').typecheck.split(' && ')).toEqual([
      'npm run typecheck --workspaces --if-present',
      'tsc -p scripts/tsconfig.json',
    ]);
    expect(readScripts('packages/swipe/package.json').typecheck.split(' && ')).toEqual([
      'tsc -p tsconfig.json',
      ...BUILD_CONFIGS.map((config) => `tsc -p ${config} --noEmit`),
    ]);
  });
});
