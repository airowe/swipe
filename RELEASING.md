# Releasing `expo-swipe`

Releases are cut from a tag on `main`. The `Release` workflow
(`.github/workflows/release.yml`) checks the tag, runs the same checks as CI,
creates the GitHub release from the matching `CHANGELOG.md` section, and (once
the npm trusted publisher is configured and enabled) publishes `expo-swipe`
to npm with provenance. Nothing depends on the state of a local checkout.

## One-time setup (repository owner only)

### npmjs.com

1. Open `https://www.npmjs.com/package/expo-swipe` → **Settings** →
   **Trusted publishing** → **Add trusted publisher** → **GitHub Actions**.
   - Organization or user: `airowe`
   - Repository: `swipe`
   - Workflow filename: `release.yml`
   - Environment name: leave blank (the workflow does not use an environment)
   - Allowed actions: tick direct **`npm publish`** as well as the
     always-allowed `npm stage publish`. Configurations created after
     2026-09-03 default to staged publishing only; without the direct publish
     permission `npm publish` in the workflow fails with `ENEEDAUTH`.
2. Recommended: **Settings** → **Publishing access** → **Require two-factor
   authentication and disallow tokens**. Trusted publishers keep working with
   this setting because they use short-lived OIDC tokens; npm does not prompt
   for 2FA during an OIDC publish. Staged publishing remains available if you
   prefer to approve each version with 2FA.
3. A new trusted publisher configuration must complete its first successful
   publish within 2 days or it expires; delete and recreate it if that happens.

### GitHub

1. Create a repository variable named `NPM_TRUSTED_PUBLISHING` with value
   `true` (**Settings** → **Secrets and variables** → **Actions** →
   **Variables**). The `publish-npm` job is skipped while this variable is
   unset or has any other value. If it is set before step 1 above is done,
   `npm publish` runs and fails with `Unable to authenticate` (`ENEEDAUTH`);
   it never falls back to a token, and no npm secret is stored in the
   repository.
2. Recommended: **Settings** → **Actions** → **General** → **Workflow
   permissions** → **Read repository contents and packages permissions**
   (the default for new repositories). Both workflows also declare their own
   `permissions` blocks.
3. No secrets, environments or branch protection rules are required by these
   workflows.

## Cutting a release

1. Update the version in all six places (the `release consistency` check
   enforces that they agree):
   - `packages/swipe/package.json` `version`
   - `package-lock.json` `packages["packages/swipe"].version`
   - `packages/swipe/package.spec.ts` (`expect(manifest.version).toBe(...)`)
   - the `**Releases:**` line in `README.md` and in `packages/swipe/README.md`
   - `CHANGELOG.md`: move `[Unreleased]` notes under a new dated
     `## [X.Y.Z] - YYYY-MM-DD` heading at the top. Write what the version
     contains; do not write whether it is published on npm.
2. Open a PR to `main`. CI must pass (`npm ci`, typecheck, tests, pack check,
   release consistency check).
3. After merging, tag the merge commit on `main` and push the tag:

   ```sh
   git fetch origin
   git checkout main && git reset --hard origin/main
   git tag -a vX.Y.Z -m "expo-swipe X.Y.Z"
   git push origin vX.Y.Z
   ```

   Pushing the tag starts the `Release` workflow:
   - `verify` fails unless the tag (without `v`) equals
     `packages/swipe/package.json` `version`, the commit is an ancestor of
     `origin/main`, and the CI checks pass.
   - `github-release` creates the GitHub release with the `CHANGELOG.md`
     section for that version as its notes.
   - `publish-npm` runs only when `NPM_TRUSTED_PUBLISHING` is `true`; it
     installs from a clean checkout and runs `npm publish` in
     `packages/swipe`, where `prepack` deletes `dist` and rebuilds. Provenance
     is generated automatically for a public repository. There is no
     `--provenance` flag or token to manage.
4. Check the registry after the workflow finishes:

   ```sh
   npm view expo-swipe@X.Y.Z version dist.integrity
   npm view expo-swipe dist-tags
   ```

   npm does not publish a propagation SLA; the registry metadata is normally
   visible within seconds to a few minutes, and mirrors/CDNs can lag longer.
   A version submitted with `npm stage publish` instead of `npm publish` is
   **staged**: it sits in a review queue and is not installable until a
   maintainer approves it with 2FA (`npm stage approve` or the Staged Packages
   tab on npmjs.com). Staging a new package creates a public `0.0.0-stage`
   placeholder.

## Backfilling tags and releases for 0.4.0–0.6.2

GitHub has no tags for the six versions from 0.4.0 to 0.6.2. On 2026-12-24
`git ls-remote --tags origin` listed `v0.1.0`, `v0.2.0`, `v0.2.1`, `v0.3.0`,
`v0.7.0`, `v0.8.0`, `v0.9.0` and `v0.10.0`. npm has 0.4.0, 0.5.0, 0.5.1, 0.6.0
and 0.6.1; whether it has 0.6.2 is not recorded here. Each tag belongs on the
`main` commit that had that version in its manifest when npm accepted the publish
(publish times from the registry's `time` field):

| Version | Commit | Commit time (UTC) | npm publish time (UTC) |
| --- | --- | --- | --- |
| 0.4.0 | `4d2bb18` | 2026-12-20T22:04:42Z | 2026-12-20T22:11:13Z |
| 0.5.0 | `0a02e6d` | 2026-12-21T03:33:07Z | 2026-12-21T13:07:42Z |
| 0.5.1 | `6df872c` | 2026-12-21T14:51:49Z | 2026-12-21T15:25:55Z |
| 0.6.0 | `69996e0` | 2026-12-21T15:32:43Z | 2026-12-21T16:07:42Z |
| 0.6.1 | `240d601` | 2026-12-21T17:39:38Z | 2026-12-21T19:35:21Z |
| 0.6.2 | `6d31451` | 2026-12-21T19:59:32Z | not recorded |

Notes on the choices:

- `0a02e6d` introduced version 0.5.0; `2eec993` landed at 14:41Z, after 0.5.0
  was published at 13:07Z, and is part of 0.5.1.
- `6df872c` is the 0.5.1 release commit. The published 0.5.1 tarball is not a
  clean build of it: it has 153 files where `6df872c` builds 146, and the seven
  extra compiled files (`doctor`, `init`, `appConfig`, `babelConfig`, `diff`,
  `metroConfig`, `rootComponent`) were left in `dist/` by an earlier build of
  the 0.6.0 work. The tag still belongs on `6df872c`; say so in its release
  notes.
- `69996e0` is the last commit with version 0.6.0 before `240d601` bumped to
  0.6.1, and its `clean`/`prepack` scripts are present in the published 0.6.0
  tarball.
- `240d601` is the 0.6.1 release commit. 0.6.1 was published before #29 was
  merged, so it does not contain the lockout and `doctor` fixes; those are 0.6.2.
- `6d31451` is the 0.6.2 release commit. #30 merged it as `aea36e3`, which has the
  same files.

Create the missing tags and releases with `gh release create <tag> --target
<full commit SHA>`, which creates the tag on GitHub at that commit together
with the release. Give the full SHA with `--target`: a commit written after the
tag name is read as a file to upload, and without `--target` the tag is cut from
the newest commit on `main`. `--latest=false` keeps an old version from being
marked as the latest release.

0.4.0 to 0.6.1 have no workflow files in their commits, so their tags have no
`Release` workflow to start. Run from the repository root on an up-to-date
`main`:

```sh
gh release create v0.4.0 --target 4d2bb18117c35c85cb85e58644004d446dd3d728 --latest=false \
  --title "expo-swipe 0.4.0" \
  --notes "$(node scripts/check-release-consistency.mjs --notes 0.4.0)"
gh release create v0.5.0 --target 0a02e6dc429608d0734339d58cdf920eae683f0f --latest=false \
  --title "expo-swipe 0.5.0" \
  --notes "$(node scripts/check-release-consistency.mjs --notes 0.5.0)"
gh release create v0.5.1 --target 6df872c9e287f370a17dbef3e24ccc0ccf67233f --latest=false \
  --title "expo-swipe 0.5.1" \
  --notes "$(node scripts/check-release-consistency.mjs --notes 0.5.1)"
gh release create v0.6.0 --target 69996e0e190831dbc7f66ee27e9278ca94a7208a --latest=false \
  --title "expo-swipe 0.6.0" \
  --notes "$(node scripts/check-release-consistency.mjs --notes 0.6.0)"
gh release create v0.6.1 --target 240d60101b95d3b73f0b4b3e1cbe271c2dc0aeb6 --latest=false \
  --title "expo-swipe 0.6.1" \
  --notes "$(node scripts/check-release-consistency.mjs --notes 0.6.1)"
```

`6d31451` (0.6.2) does contain `release.yml`, so creating its tag can start the
`Release` workflow. If `NPM_TRUSTED_PUBLISHING` is `true`, that run tries to
publish 0.6.2 to npm. Before creating the tag:

1. Run `npm view expo-swipe@0.6.2 version` to see whether npm has it, and fill in
   the table.
2. Run `gh variable get NPM_TRUSTED_PUBLISHING`. If it prints `true`, set it to
   `false` until the run for `v0.6.2` has finished, then set it back.

```sh
gh release create v0.6.2 --target 6d31451ef3e52c2a41a79a9fbb33f294d50f8b67 --latest=false \
  --title "expo-swipe 0.6.2" \
  --notes "$(node scripts/check-release-consistency.mjs --notes 0.6.2)"
```

If the workflow does run, its `github-release` job fails when the release already
exists. That failure is harmless. Check the result with
`git ls-remote --tags origin` and `gh release list`.
