import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const REPO_ROOT = resolve(import.meta.dir, '..');
const CHECKED_DIRS = ['packages/swipe', 'scripts', 'example'];
const CHECKED_CONFIGS = ['packages/swipe/tsconfig.json', 'scripts/tsconfig.json', 'example/tsconfig.json'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.cjs', '.mjs'];
const SKIPPED = ['**/node_modules', '**/.expo', 'packages/swipe/dist'];
const BUILD_CONFIGS = ['babel/tsconfig.json', 'server/tsconfig.json', 'client/tsconfig.build.json'];

/** @param {string} path */
function readScripts(path) {
  return JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8')).scripts;
}

/** @param {string} config */
function parseConfig(config) {
  const path = join(REPO_ROOT, config);
  const { config: json, error } = ts.readConfigFile(path, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts.parseJsonConfigFileContent(json, ts.sys, resolve(path, '..'));
}

/** @param {string} config */
function filesCoveredBy(config) {
  return parseConfig(config).fileNames;
}

describe('npm run typecheck', () => {
  it('covers every source, spec and script file', () => {
    const covered = new Set(CHECKED_CONFIGS.flatMap(filesCoveredBy));
    const files = CHECKED_DIRS.flatMap((dir) =>
      ts.sys.readDirectory(join(REPO_ROOT, dir), EXTENSIONS, SKIPPED.map((path) => join(REPO_ROOT, path))),
    );
    expect(files.length).toBeGreaterThan(200);
    expect(files.filter((file) => !covered.has(file)).map((file) => relative(REPO_ROOT, file))).toEqual([]);
  });

  it('checks the types of every JavaScript file it covers', () => {
    const unchecked = CHECKED_CONFIGS.flatMap((config) => {
      if (parseConfig(config).options.checkJs) return [];
      const scripts = filesCoveredBy(config).filter((file) => /\.[cm]?js$/.test(file));
      return scripts.filter((file) => !/^\/\/ @ts-check$/m.test(readFileSync(file, 'utf8')));
    });
    expect(unchecked.map((file) => relative(REPO_ROOT, file))).toEqual([]);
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
