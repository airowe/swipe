import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ path: string, text: string }} Doc */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PUBLISH_STATE_PATTERNS = [
  /\bunpublished\b/i,
  /\bnot (?:yet )?published\b/i,
  /\bnot on npm\b/i,
  /\bpublished on npm\b/i,
  /\blatest on npm\b/i,
  /\bpublished to npm\b/i,
  /\bawaiting (?:publish|release)\b/i,
];

/**
 * @param {string} path
 * @param {string} text
 */
function findPublishStateStatements(path, text) {
  /** @type {string[]} */
  const violations = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    for (const pattern of PUBLISH_STATE_PATTERNS) {
      const match = line.match(pattern);
      if (match) {
        violations.push(
          `${path}:${index + 1} states publish state ("${match[0]}"): ${line.trim()}`,
        );
        break;
      }
    }
  });
  return violations;
}

/** @param {string} changelog */
function topDatedEntry(changelog) {
  for (const line of changelog.split('\n')) {
    const match = line.match(/^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})\s*$/);
    if (match) return { version: match[1], date: match[2] };
  }
  return null;
}

/** @param {string} text */
export function readmeReleaseVersion(text) {
  for (const line of text.split('\n')) {
    if (!/^\s*\*\*Releases:\*\*/.test(line)) continue;
    const match = line.match(/\b(\d+\.\d+\.\d+)\b/);
    return match ? match[1] : null;
  }
  return null;
}

/**
 * @param {string} tag
 * @param {string} manifestVersion
 */
export function checkTagVersion(tag, manifestVersion) {
  if (!tag.startsWith('v')) return `tag ${tag} must start with v`;
  const version = tag.slice(1);
  if (version !== manifestVersion) {
    return `tag ${tag} does not match packages/swipe/package.json version ${manifestVersion}`;
  }
  return null;
}

const RELEASE_READMES = ['README.md', 'packages/swipe/README.md'];

/**
 * @param {{
 *   manifestVersion?: string,
 *   lockfileVersion?: string,
 *   manifestTestVersion: string | null,
 *   changelog: string,
 *   docs?: readonly Doc[],
 *   readmes?: readonly Doc[],
 * }} input
 */
export function checkReleaseConsistency({
  manifestVersion,
  lockfileVersion,
  manifestTestVersion,
  changelog,
  docs = [],
  readmes = [],
}) {
  const violations = [];

  if (!manifestVersion) {
    violations.push('packages/swipe/package.json has no version');
  }
  if (lockfileVersion !== manifestVersion) {
    violations.push(
      `package-lock.json packages/swipe version ${lockfileVersion ?? '(missing)'} does not match packages/swipe/package.json version ${manifestVersion}`,
    );
  }
  if (!manifestTestVersion) {
    violations.push('packages/swipe/package.spec.ts does not assert the manifest version');
  } else if (manifestTestVersion !== manifestVersion) {
    violations.push(
      `packages/swipe/package.spec.ts asserts version ${manifestTestVersion} but packages/swipe/package.json is ${manifestVersion}`,
    );
  }

  const entry = topDatedEntry(changelog);
  if (!entry) {
    violations.push('CHANGELOG.md has no dated release entry');
  } else if (entry.version !== manifestVersion) {
    violations.push(
      `CHANGELOG.md top dated entry is ${entry.version} but packages/swipe/package.json is ${manifestVersion}`,
    );
  }

  violations.push(...findPublishStateStatements('CHANGELOG.md', changelog));
  for (const doc of docs) {
    violations.push(...findPublishStateStatements(doc.path, doc.text));
  }

  for (const path of RELEASE_READMES) {
    const readme = readmes.find((doc) => doc.path === path);
    const named = readme ? readmeReleaseVersion(readme.text) : null;
    if (!named) {
      violations.push(`${path} has no **Releases:** line naming a version`);
    } else if (named !== manifestVersion) {
      violations.push(
        `${path} names ${named} as the newest release but packages/swipe/package.json is ${manifestVersion}`,
      );
    }
  }

  return { violations };
}

/**
 * @param {string} changelog
 * @param {string} version
 */
export function extractChangelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const heading = new RegExp(`^## \\[${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\](?: - .*)?$`);
  const start = lines.findIndex((line) => heading.test(line.trim()));
  if (start === -1) {
    throw new Error(`CHANGELOG.md has no section for version ${version}`);
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^## /.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n').trimEnd();
}

/** @param {string} root */
function collectDocs(root) {
  const paths = ['README.md', 'SECURITY.md', 'packages/swipe/README.md'];
  const docsDir = join(root, 'docs');
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.md')) paths.push(relative(root, full).split('\\').join('/'));
    }
  };
  walk(docsDir);
  return paths
    .sort()
    .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
}

/** @param {string} source */
function readManifestTestVersion(source) {
  const match = source.match(/expect\(manifest\.version\)\.toBe\(['"]([^'"]+)['"]\)/);
  return match ? match[1] : null;
}

/** @param {readonly string[]} argv */
function main(argv) {
  const notesIndex = argv.indexOf('--notes');
  if (notesIndex !== -1) {
    const version = argv[notesIndex + 1];
    if (!version) throw new Error('--notes requires a version');
    const changelog = readFileSync(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
    process.stdout.write(`${extractChangelogSection(changelog, version)}\n`);
    return 0;
  }
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex !== -1 ? resolve(argv[rootIndex + 1] ?? '') : REPO_ROOT;
  const manifest = JSON.parse(readFileSync(join(root, 'packages/swipe/package.json'), 'utf8'));

  const tagIndex = argv.indexOf('--tag');
  if (tagIndex !== -1) {
    const tag = argv[tagIndex + 1];
    if (!tag) throw new Error('--tag requires a tag name');
    const violation = checkTagVersion(tag, manifest.version);
    if (violation) {
      console.error(`release tag check failed: ${violation}`);
      return 1;
    }
    console.log(`release tag check passed: ${tag} matches expo-swipe ${manifest.version}`);
    return 0;
  }

  const lockfile = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const manifestTest = readFileSync(join(root, 'packages/swipe/package.spec.ts'), 'utf8');
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');

  const { violations } = checkReleaseConsistency({
    manifestVersion: manifest.version,
    lockfileVersion: lockfile.packages?.['packages/swipe']?.version,
    manifestTestVersion: readManifestTestVersion(manifestTest),
    changelog,
    docs: collectDocs(root),
    readmes: RELEASE_READMES.map((path) => ({
      path,
      text: readFileSync(join(root, path), 'utf8'),
    })),
  });

  if (violations.length > 0) {
    console.error('release consistency check failed:');
    for (const violation of violations) console.error(`  - ${violation}`);
    return 1;
  }
  console.log(`release consistency check passed for expo-swipe ${manifest.version}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
