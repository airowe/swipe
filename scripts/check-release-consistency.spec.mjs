import { describe, expect, it } from 'bun:test';
import {
  checkReleaseConsistency,
  checkTagVersion,
  extractChangelogSection,
} from './check-release-consistency.mjs';

const VERSION = '1.2.3';

const CHANGELOG = `# Changelog

## [Unreleased]

## [${VERSION}] - 2026-12-21

### Added

- A thing.

## [1.2.2] - 2026-12-20

### Fixed

- Another thing.
`;

const README_RELEASE_LINE = `**Releases:** \`expo-swipe\` ${VERSION} fixes a thing. 1.2.2 did another.\n`;
const PACKAGE_README_RELEASE_LINE = `**Releases:** ${VERSION} fixes a thing. 1.2.2 did another.\n`;

function fixture(overrides = {}) {
  return {
    manifestVersion: VERSION,
    lockfileVersion: VERSION,
    manifestTestVersion: VERSION,
    changelog: CHANGELOG,
    docs: [{ path: 'README.md', text: 'Install with npm install expo-swipe.\n' }],
    readmes: [
      { path: 'README.md', text: README_RELEASE_LINE },
      { path: 'packages/swipe/README.md', text: PACKAGE_README_RELEASE_LINE },
    ],
    ...overrides,
  };
}

describe('checkReleaseConsistency', () => {
  it('passes when manifest, lockfile, manifest test and changelog agree', () => {
    expect(checkReleaseConsistency(fixture()).violations).toEqual([]);
  });

  it('fails when the lockfile version differs from the manifest', () => {
    const { violations } = checkReleaseConsistency(fixture({ lockfileVersion: '1.2.2' }));
    expect(violations).toEqual([
      'package-lock.json packages/swipe version 1.2.2 does not match packages/swipe/package.json version 1.2.3',
    ]);
  });

  it('fails when the manifest test asserts a different version', () => {
    const { violations } = checkReleaseConsistency(fixture({ manifestTestVersion: '1.2.2' }));
    expect(violations).toEqual([
      'packages/swipe/package.spec.ts asserts version 1.2.2 but packages/swipe/package.json is 1.2.3',
    ]);
  });

  it('fails when the manifest test does not assert a version', () => {
    const { violations } = checkReleaseConsistency(fixture({ manifestTestVersion: null }));
    expect(violations).toEqual([
      'packages/swipe/package.spec.ts does not assert the manifest version',
    ]);
  });

  it('fails when the top dated changelog entry is a different version', () => {
    const changelog = CHANGELOG.replace(`## [${VERSION}] - 2026-12-21`, '## [1.2.2] - 2026-12-21');
    const { violations } = checkReleaseConsistency(fixture({ changelog }));
    expect(violations).toEqual([
      'CHANGELOG.md top dated entry is 1.2.2 but packages/swipe/package.json is 1.2.3',
    ]);
  });

  it('fails when the changelog has no dated entry', () => {
    const changelog = '# Changelog\n\n## [Unreleased]\n';
    const { violations } = checkReleaseConsistency(fixture({ changelog }));
    expect(violations).toEqual(['CHANGELOG.md has no dated release entry']);
  });

  it('fails when the changelog states a publish state', () => {
    const changelog = CHANGELOG.replace('### Added', '> Published on npm.\n\n### Added');
    const { violations } = checkReleaseConsistency(fixture({ changelog }));
    expect(violations).toEqual([
      'CHANGELOG.md:7 states publish state ("Published on npm"): > Published on npm.',
    ]);
  });

  it('fails when a doc says a version is unpublished or not on npm', () => {
    const docs = [
      { path: 'README.md', text: 'Line one.\nThis version is not yet published to npm.\n' },
      { path: 'docs/GUIDE.md', text: 'The latest on npm is 0.2.1.\n' },
    ];
    const { violations } = checkReleaseConsistency(fixture({ docs }));
    expect(violations).toEqual([
      'README.md:2 states publish state ("not yet published"): This version is not yet published to npm.',
      'docs/GUIDE.md:1 states publish state ("latest on npm"): The latest on npm is 0.2.1.',
    ]);
  });

  it('fails when a doc says a version is unpublished', () => {
    const docs = [{ path: 'docs/GUIDE.md', text: 'Version 0.3.0 was unpublished.\n' }];
    const { violations } = checkReleaseConsistency(fixture({ docs }));
    expect(violations).toEqual([
      'docs/GUIDE.md:1 states publish state ("unpublished"): Version 0.3.0 was unpublished.',
    ]);
  });

  it('fails when README.md names a different newest release', () => {
    const readmes = [
      { path: 'README.md', text: README_RELEASE_LINE.replace(VERSION, '1.2.2') },
      { path: 'packages/swipe/README.md', text: PACKAGE_README_RELEASE_LINE },
    ];
    const { violations } = checkReleaseConsistency(fixture({ readmes }));
    expect(violations).toEqual([
      'README.md names 1.2.2 as the newest release but packages/swipe/package.json is 1.2.3',
    ]);
  });

  it('fails when packages/swipe/README.md names a different newest release', () => {
    const readmes = [
      { path: 'README.md', text: README_RELEASE_LINE },
      { path: 'packages/swipe/README.md', text: PACKAGE_README_RELEASE_LINE.replace(VERSION, '1.2.2') },
    ];
    const { violations } = checkReleaseConsistency(fixture({ readmes }));
    expect(violations).toEqual([
      'packages/swipe/README.md names 1.2.2 as the newest release but packages/swipe/package.json is 1.2.3',
    ]);
  });

  it('fails when a README has no release line naming a version', () => {
    const readmes = [
      { path: 'README.md', text: '# Swipe\n' },
      { path: 'packages/swipe/README.md', text: PACKAGE_README_RELEASE_LINE },
    ];
    const { violations } = checkReleaseConsistency(fixture({ readmes }));
    expect(violations).toEqual(['README.md has no **Releases:** line naming a version']);
  });
});

describe('checkTagVersion', () => {
  it('accepts a v-prefixed tag that matches the manifest version', () => {
    expect(checkTagVersion('v1.2.3', VERSION)).toBeNull();
  });

  it('rejects a tag that does not match the manifest version', () => {
    expect(checkTagVersion('v0.3.0', '0.6.1')).toBe(
      'tag v0.3.0 does not match packages/swipe/package.json version 0.6.1',
    );
  });

  it('rejects a tag without the v prefix', () => {
    expect(checkTagVersion('1.2.3', VERSION)).toBe('tag 1.2.3 must start with v');
  });
});

describe('extractChangelogSection', () => {
  it('returns the section for the requested version up to the next heading', () => {
    expect(extractChangelogSection(CHANGELOG, VERSION)).toBe(
      '## [1.2.3] - 2026-12-21\n\n### Added\n\n- A thing.',
    );
  });

  it('throws when the version has no section', () => {
    expect(() => extractChangelogSection(CHANGELOG, '9.9.9')).toThrow(
      'CHANGELOG.md has no section for version 9.9.9',
    );
  });
});
