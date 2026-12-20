# Changelog

All notable changes to `expo-swipe` are recorded here. Releases are also published on the [GitHub releases page](https://github.com/airowe/swipe/releases).

## [Unreleased]

## [0.3.0] - 2026-12-20

> In `main`; not yet published to npm (latest on npm is 0.2.1).

### Added

- Pull request mode: `--pr` on the CLI or `SWIPE_PR=1`. Every keep still writes the change into the working folder and also commits exactly the files Swipe wrote to a session branch `swipe/<date>-<short id>`, pushes it, and opens or updates one pull request against the branch you had checked out.
- Preflight at server start checks the git repository, remote, checked-out branch and `gh` sign-in; if a check fails it prints one line and starts with pull request mode off.
- Kept card shows `Added to pull request #12` or one plain failure sentence; the token count line stays.
- `docs/HANDOFF.md`: hand-off guide covering development builds, internal distribution, `--lan --pr`, the designer/developer flow and the limits.

### Changed

- Commits are built with a temporary git index and pushed directly to the session branch, leaving the developer's branch, index and unrelated uncommitted edits untouched. A file that already had uncommitted edits skips the commit for that keep and reports it.
- Soft failures: if the commit, push or pull request step fails, the local keep still succeeds.

## [0.2.1] - 2026-12-20

### Added

- Design tokens: discovery from `--tokens`/`SWIPE_TOKENS`, a W3C Design Tokens 2025.10 file (`*.tokens.json`, `tokens.json`) or a conventional theme module (`theme.ts`, `colors.ts`, `constants/theme.ts`, …), parsed with the Babel parser and never executed.
- Token-aware plan and version prompts, validation that rejects unknown token references, and the detected token module as the only added allowed import.
- Style strip shows the app's named colour tokens before the wheel; radius and spacing sliders snap to token values and write token expressions; existing token expressions are rewritten safely; the Kept card reports `N of M values from your theme`.
- Figma frame links in Ask → link: rendered through the Figma REST API (`FIGMA_TOKEN` or `--figma-token-file`) with a bounded summary of exact design values added to the prompt; ordinary links still use Chrome screenshots.
- New S-mark icon on the floating bubble and toggle.

### Changed

- `BRAND_ICON_URI` is typed as `string` so generated declarations do not inline the image.

## [0.2.0] - 2026-12-19

### Added

- Bare React Native support: the main `expo-swipe` entry has no `expo` or `expo-ai` references and bundles in a plain React Native app with `module:@react-native/babel-preset`.
- `expo-swipe/expo` entry point that wires on-device request chips and transcript cleanup.

### Changed

- `expo` and `expo-ai` are optional peer dependencies; installing `expo-swipe` in a bare app no longer installs Expo.
- **Upgrading from 0.1.x:** import `SwipeProvider` from `expo-swipe/expo` (and keep `expo-ai` installed) to keep on-device features.

## [0.1.0] - 2026-12-19

### Added

- First npm release: one publishable package with the compiled in-app client, Babel plugin, server and the `expo-swipe` CLI (`--root`, `--port`, `--lan`, `--token-file`, `--pool-size`, `--help`, `--version`; `SWIPE_*` environment variables).
- TypeScript declarations and `exports` for `.` and `./babel`.
- Movable pill menu: drag to dock at the top or bottom, collapse to the edge bubble, hide behind the edge tab, with More entries and accessible labels.
- MIT license.
