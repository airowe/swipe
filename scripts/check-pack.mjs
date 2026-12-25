import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ files?: string[], bin?: string | Record<string, string> }} Manifest */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PACKAGE_DIR = join(REPO_ROOT, 'packages/swipe');

const SOURCE_DIRS = ['babel', 'client', 'server', 'shared'];
const DECLARATION_DIRS = ['babel', 'client', 'shared'];
const SOURCE_FILE = /\.(ts|tsx)$/;
const SPEC_FILE = /\.spec\.(js|jsx|ts|tsx|mjs|mts|cjs|cts)$/;
const COMPILED_FILE = /\.(js|d\.ts)$/;
const SOURCE_MAP = /\.map$/;
const SECRET_FILE = /^(\.swipe-token|\.env(\..*)?|\.npmrc|\.netrc|id_rsa.*|id_ed25519.*)$|\.(pem|key)$/;

/** @param {string} path */
function toPosix(path) {
  return path.split(sep).join('/');
}

/** @param {string} packageDir */
export function listSourceFiles(packageDir) {
  /** @type {string[]} */
  const files = [];
  for (const dir of SOURCE_DIRS) {
    /** @param {string} current */
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts') && !SPEC_FILE.test(entry.name)) {
          files.push(toPosix(relative(packageDir, full)));
        }
      }
    };
    const sourceDir = join(packageDir, dir);
    if (existsSync(sourceDir)) walk(sourceDir);
  }
  return files.sort();
}

/** @param {readonly string[]} sources */
export function expectedDistFiles(sources) {
  const expected = [];
  for (const source of sources) {
    if (source.endsWith('.d.ts') || SPEC_FILE.test(source)) continue;
    const dir = source.split('/')[0];
    if (!SOURCE_DIRS.includes(dir)) continue;
    const stem = `dist/${source.replace(SOURCE_FILE, '')}`;
    expected.push(`${stem}.js`);
    if (DECLARATION_DIRS.includes(dir)) expected.push(`${stem}.d.ts`);
  }
  return expected.sort();
}

/** @param {string} entry */
function normalizeManifestEntry(entry) {
  return entry.replace(/^\.\//, '').replace(/\/+$/, '');
}

/** @param {Manifest} manifest */
function binTargets(manifest) {
  if (typeof manifest.bin === 'string') return [normalizeManifestEntry(manifest.bin)];
  if (manifest.bin && typeof manifest.bin === 'object') {
    return Object.values(manifest.bin)
      .filter((value) => typeof value === 'string')
      .map(normalizeManifestEntry);
  }
  return [];
}

/** @param {Manifest} manifest */
export function expectedPackageFiles(manifest) {
  const expected = new Set(['package.json']);
  const targets = binTargets(manifest);
  for (const target of targets) expected.add(target);
  const entries = Array.isArray(manifest.files) ? manifest.files : [];
  for (const entry of entries) {
    const normalized = normalizeManifestEntry(entry);
    if (!normalized || normalized === 'dist') continue;
    if (targets.some((target) => target.startsWith(`${normalized}/`))) continue;
    expected.add(normalized);
  }
  return [...expected].sort();
}

/**
 * @param {string} file
 * @param {Manifest} manifest
 */
function isAllowedByManifest(file, manifest) {
  if (file === 'package.json') return true;
  const entries = Array.isArray(manifest.files) ? manifest.files : [];
  return entries.some((entry) => {
    const normalized = normalizeManifestEntry(entry);
    return file === normalized || file.startsWith(`${normalized}/`);
  });
}

/**
 * @param {string} distFile
 * @param {ReadonlySet<string>} sourceSet
 */
function hasMatchingSource(distFile, sourceSet) {
  const stem = distFile.replace(/^dist\//, '').replace(COMPILED_FILE, '');
  return sourceSet.has(`${stem}.ts`) || sourceSet.has(`${stem}.tsx`);
}

/** @param {{ files: readonly string[], sources: readonly string[], manifest: Manifest }} input */
export function verifyTarball({ files, sources, manifest }) {
  const violations = [];
  const normalized = [...new Set(files.map((f) => f.replace(/^package\//, '')))].sort();
  const sourceSet = new Set(sources);
  const expected = expectedDistFiles(sources);
  const expectedSet = new Set(expected);
  const expectedNonDist = new Set(expectedPackageFiles(manifest));
  const normalizedSet = new Set(normalized);
  const presentDist = new Set(normalized.filter((f) => f.startsWith('dist/')));

  for (const file of normalized) {
    if (!isAllowedByManifest(file, manifest)) {
      violations.push(`file outside manifest files: ${file}`);
    } else if (!file.startsWith('dist/') && !expectedNonDist.has(file)) {
      violations.push(`unexpected file in tarball: ${file}`);
    }
    if (SPEC_FILE.test(file)) {
      violations.push(`spec file in tarball: ${file}`);
    }
    if (SOURCE_MAP.test(file)) {
      violations.push(`source map in tarball (no source maps are published): ${file}`);
    }
    if (SECRET_FILE.test(basename(file))) {
      violations.push(`token or secret file in tarball: ${file}`);
    }
  }

  for (const file of expectedNonDist) {
    if (!normalizedSet.has(file)) {
      violations.push(`missing file in tarball: ${file}`);
    }
  }

  for (const file of presentDist) {
    if (SOURCE_MAP.test(file) || SECRET_FILE.test(basename(file))) continue;
    if (!COMPILED_FILE.test(file)) {
      violations.push(`unexpected file in dist: ${file}`);
      continue;
    }
    if (!hasMatchingSource(file, sourceSet)) {
      violations.push(`compiled file without a matching source: ${file}`);
    } else if (!expectedSet.has(file)) {
      violations.push(`unexpected compiled file in tarball: ${file}`);
    }
  }

  for (const file of expected) {
    if (!presentDist.has(file)) {
      const stem = file.replace(/^dist\//, '').replace(COMPILED_FILE, '');
      const source = sourceSet.has(`${stem}.ts`) ? `${stem}.ts` : `${stem}.tsx`;
      violations.push(`missing compiled file for source ${source}: ${file}`);
    }
  }

  return { violations: [...new Set(violations)].sort(), fileCount: normalized.length };
}

/** @param {readonly string[]} argv */
function parseArgs(argv) {
  const args = { packageDir: DEFAULT_PACKAGE_DIR, skipBuild: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--package-dir') {
      args.packageDir = resolve(argv[i + 1] ?? '');
      i += 1;
    } else if (arg === '--skip-build') {
      args.skipBuild = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return args;
}

/** @param {readonly string[]} argv */
function main(argv) {
  const { packageDir, skipBuild } = parseArgs(argv);
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const sources = listSourceFiles(packageDir);
  const destination = mkdtempSync(join(tmpdir(), 'swipe-pack-check-'));
  try {
    const packArgs = ['pack', '--pack-destination', destination];
    if (skipBuild) packArgs.push('--ignore-scripts');
    execFileSync('npm', packArgs, { cwd: packageDir, stdio: ['ignore', 'ignore', 'inherit'] });
    const tarball = readdirSync(destination).find((f) => f.endsWith('.tgz'));
    if (!tarball) throw new Error('npm pack produced no tarball');
    const listing = execFileSync('tar', ['-tzf', join(destination, tarball)], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    const files = listing.split('\n').filter((line) => line && !line.endsWith('/'));
    const { violations, fileCount } = verifyTarball({ files, sources, manifest });
    if (violations.length > 0) {
      console.error(`pack check failed for ${tarball} (${fileCount} files):`);
      for (const violation of violations) console.error(`  - ${violation}`);
      return 1;
    }
    console.log(`pack check passed for ${tarball}: ${fileCount} files match ${sources.length} sources`);
    return 0;
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
