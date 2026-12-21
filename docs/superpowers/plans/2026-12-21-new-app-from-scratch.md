# New App From Scratch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npx expo-swipe new <dir> [--prompt <text>]` scaffolds a minimal Expo SDK 58 Expo Router app with Swipe already wired and, when a prompt is given, generates the initial app screens/theme/components with Nexus, validated before writing.

**Architecture:** Reuses the shared candidate-file protocol and validator from Plan A (`docs/superpowers/plans/2026-12-21-new-screen-insert-component.md`, Task 1), a string-based Expo Router scaffold template (no bundled assets), atomic writes with rollback, and the existing Nexus pool. The scaffold already contains `SwipeProvider` behind `__DEV__` and the Swipe Babel plugin, so the generated app supports Plan A's in-app flows immediately.

**Tech Stack:** TypeScript strict, Node 20+, Bun tests, existing Swipe CLI/runner/init helpers, Expo SDK 58 Expo Router template.

**Spec:** `docs/superpowers/specs/2026-12-21-app-generation-design.md`

**Prerequisite:** Plan A Task 1 (`candidateFiles.ts`, `generateValidation.ts`) must be merged first; this plan extends `validateGeneratedFiles` with `defaultExportFiles`.

## Global Constraints

- No new npm dependency.
- `new` is the only command allowed to run a package manager or `git init`/`git commit`; `init` keeps its current guarantees. `--no-install` skips `npm install`; `--dry-run` writes and runs nothing.
- The scaffold fixes `package.json`, `app.json`, `babel.config.js`, `tsconfig.json`, `app/_layout.tsx`, `.gitignore`; Nexus may only create/edit `app/index.tsx`, other `app/<route>.tsx`, and files under `src/`. Generated files never include protected paths.
- Every generated path goes through `resolveInsideRoot`; validation runs before any generated file is written; a failed generation leaves the scaffold intact and runnable.
- Model output is untrusted; prompts label inputs as data. No secrets in generated files or logs.
- Before every commit run from repo root: `npm test`, `npm run typecheck`, `npm run check:pack`, `npm run check:release`. Conventional Commits; no AI tool names or co-author lines.

## Review Focus

- Target directory exists and is not empty: refuses without `--force`; `--force` only overwrites scaffold paths and never deletes unrelated files.
- `npm install` fails or `--no-install` is passed: scaffold stays intact, clear next command is printed, and failure exit code is non-zero when install fails.
- Model returns a protected path (`app/_layout.tsx`, `package.json`, `babel.config.js`) or a traversal path: candidate rejected, nothing written.
- Model returns a file set that fails parse/compile/import validation or a route file without a default component export: nothing written, error names the file and reason.
- A write fails partway through generation: rollback restores the original `app/index.tsx` and removes newly created files.

---

### Task 1: Expo Router scaffold template

**Files:**
- Create: `packages/swipe/server/src/newAppTemplate.ts`
- Test: `packages/swipe/server/src/newAppTemplate.spec.ts`

**Interfaces:**
- Consumes: `GeneratedFile` type from `./generateValidation` (Plan A Task 1, present because this branch stacks on Plan A); `analyzeRootComponent` from `./rootComponent`; `analyzeBabelConfig`/`checkBabelModules` from `./babelConfig` (tests). The spec uses `validateGeneratedFiles` from `./generateValidation`.
- Produces:
  - `slugifyAppName(name: string): string | null` (lowercase, non-alphanumeric runs to `-`, trim `-`, require `/^[a-z][a-z0-9-]*$/`)
  - `scaffoldAppFiles(input: { name: string; slug: string; swipeVersion: string }): GeneratedFile[]`

Files in the scaffold (content fixed by this task):
- `package.json`: `name: slug`, `version: '0.1.0'`, `private: true`, `main: 'expo-router/entry'`, scripts `start`/`ios`/`android`/`web`, dependencies copied from a fresh `create-expo-app --template default` on 2026-12-21 restricted to `expo` (~58.1.4), `expo-router` (~58.1.1), `expo-status-bar` (~58.0.6), `expo-linking` (~58.0.17), `expo-constants` (~58.0.16), `react` (19.3.0), `react-native` (0.88.2), `react-native-safe-area-context` (~5.11.1), `react-native-screens` (~4.31.0); devDependencies `@types/react` (~19.3.0), `typescript` (~6.0.3), `expo-swipe` (`^${swipeVersion}`).
- `app.json`: `{ "expo": { "name": name, "slug": slug, "scheme": slug, "version": "1.0.0", "orientation": "portrait", "userInterfaceStyle": "automatic", "plugins": ["expo-router"] } }` (no icon/splash asset paths).
- `babel.config.js`: same Expo config `init` creates (`babel-preset-expo` resolved through `expo`, plus `expo-swipe/babel` with `{ root: __dirname }`).
- `tsconfig.json`: `{ "extends": "expo/tsconfig.base", "compilerOptions": { "strict": true } }`.
- `.gitignore`: `node_modules/`, `.expo/`, `.swipe-token`, `dist/`, `web-build/`.
- `app/_layout.tsx`: imports `Fragment` from `react`, `Stack` from `expo-router`, `SwipeProvider` from `expo-swipe`; `const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;`; default-exported `RootLayout` returning `<SwipeRoot><Stack /></SwipeRoot>`.
- `app/index.tsx`: placeholder default-exported `HomeScreen` with a `View`/`Text` "Open Swipe to start designing."
- `src/theme.ts`: default `theme` object with `colors` (`background`, `surface`, `text`, `textMuted`, `accent`, `border`), `spacing` (`sm`, `md`, `lg`), `radius` (`card`).

- [ ] **Step 1: Write failing tests**

```ts
it('slugifies app names and rejects names with no leading letter', () => {
  expect(slugifyAppName('My Shop')).toBe('my-shop');
  expect(slugifyAppName('123')).toBeNull();
});
it('scaffolds a valid Expo Router app with Swipe wired behind __DEV__', () => {
  // validateGeneratedFiles accepts all scaffold files with mainFile app/index.tsx;
  // analyzeRootComponent reports present for app/_layout.tsx;
  // analyzeBabelConfig reports present and checkBabelModules resolves with a fake resolver;
  // package.json main is expo-router/entry and devDependencies['expo-swipe'] === '^0.6.2';
  // no protected file content is empty; app/index.tsx has a default export.
});
it('produces no asset paths that do not exist', () => {
  // JSON.parse(app.json).expo has no icon/splash keys.
});
```

- [ ] **Step 2: Run test to confirm fail**

Run: `bun test packages/swipe/server/src/newAppTemplate.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `newAppTemplate.ts`**

Build files as string constants/template functions; keep formatting deterministic (2-space JSON with trailing newline). No filesystem access.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test packages/swipe/server/src/newAppTemplate.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/newAppTemplate.ts packages/swipe/server/src/newAppTemplate.spec.ts
git commit -m "feat(server): add Expo Router app scaffold template"
```

---

### Task 2: `new` CLI subcommand and scaffold runner

**Files:**
- Create: `packages/swipe/server/src/newApp.ts`
- Modify: `packages/swipe/server/src/cliArgs.ts`, `packages/swipe/server/src/cli.ts`
- Test: `packages/swipe/server/src/newApp.spec.ts`, `packages/swipe/server/src/cliArgs.spec.ts`, `packages/swipe/server/src/cli.spec.ts`

**Interfaces:**
- Consumes: `scaffoldAppFiles`, `slugifyAppName` (Task 1); `writeFileAtomic`; `Runner` from `./prMode`; `parseSubcommandArgs` patterns.
- Produces:
  - `type NewSubcommandOptions = { command: 'new'; dir: string; prompt: string | undefined; install: boolean; dryRun: boolean; force: boolean; help: boolean }`
  - `parseSubcommandArgs` accepts `new <dir> [--prompt <text>] [--no-install] [--dry-run] [--force] [--help]`; missing dir or extra positional is an error.
  - `HELP_TEXT` adds `expo-swipe new <dir> [--prompt <text>] [--no-install] [--dry-run] [--force]`.
  - `type NewAppDeps = { exists: (path: string) => boolean; listDir: (path: string) => string[] | null; mkdir: (path: string) => void; writeFile: (path: string, content: string) => void; run: Runner; ask?: AskFn; readFile: (path: string) => string | null; env: NodeJS.ProcessEnv }`
  - `createNewApp(options: { dir: string; name: string; prompt?: string; install: boolean; dryRun: boolean; force: boolean; swipeVersion: string; deps: NewAppDeps }): Promise<{ ok: true; files: string[]; generated: string[]; installed: boolean; nextSteps: string[] } | { ok: false; error: string }>`
  - `CliRuntime` adds `newDeps?: NewAppDeps`; `runCli` dispatches `argv[0] === 'new'`.

- [ ] **Step 1: Write failing tests**

`cliArgs.spec.ts`: parses `new my-app`, `--prompt "a habit tracker"`, `--no-install`, `--dry-run`, `--force`; rejects missing dir and unknown flags.

`newApp.spec.ts`:
```ts
it('refuses a non-empty target directory without --force and writes nothing', async () => {});
it('dry run reports planned files and commands without writing or running anything', async () => {});
it('writes the scaffold files and runs npm install when install is enabled', async () => {
  // fake run records ['npm', ['install']] with cwd dir; files written match scaffoldAppFiles.
});
it('skips npm install with --no-install and prints the install command in next steps', async () => {});
it('returns an error when npm install fails, leaving the scaffold in place', async () => {});
it('initializes git and commits the scaffold when git succeeds', async () => {});
```
`cli.spec.ts`: `new` prints files/next steps, exit 0; failure prints error, exit 1; no claude check required for `new` (only the server start path checks claude).

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/server/src/newApp.spec.ts packages/swipe/server/src/cliArgs.spec.ts packages/swipe/server/src/cli.spec.ts`
Expected: FAIL — unknown command/option, module not found.

- [ ] **Step 3: Implement**

`newApp.ts`: resolve dir, compute name/slug; check `exists`/`listDir`: existing non-empty refuses unless `force`; write scaffold files via `deps.mkdir` + `deps.writeFile` (default Node deps use `writeFileAtomic`); run `npm install` with `cwd: dir` when `install`; run `git init -q`, `git add -A`, `git commit -m "chore: scaffold <name>"` (skip git steps on failure with a next-step note, except git init failure is non-fatal); next steps: `cd <dir>`, `npm install` if skipped, `npx expo start --ios`, and `npx expo-swipe` in a second terminal. Dry run returns planned files and commands without side effects. Wire CLI subcommand and help text; `runCli` handles `new` before the claude check.

- [ ] **Step 4: Run tests to verify pass**

Run: `bun test packages/swipe/server/src/newApp.spec.ts packages/swipe/server/src/cliArgs.spec.ts packages/swipe/server/src/cli.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/newApp.ts packages/swipe/server/src/newApp.spec.ts packages/swipe/server/src/cliArgs.ts packages/swipe/server/src/cli.ts packages/swipe/server/src/cliArgs.spec.ts packages/swipe/server/src/cli.spec.ts
git commit -m "feat(cli): add new app scaffold command"
```

---

### Task 3: Initial app generation with Nexus

**Files:**
- Create: `packages/swipe/server/src/newAppGenerate.ts`
- Modify: `packages/swipe/server/src/generateValidation.ts` (add `defaultExportFiles`), `packages/swipe/server/src/generateValidation.spec.ts`
- Test: `packages/swipe/server/src/newAppGenerate.spec.ts`

**Interfaces:**
- Consumes: `parseCandidateFiles`, `validateGeneratedFiles`, `compileSource`; `AskFn` from `./redesign`.
- Produces:
  - `validateGeneratedFiles` input adds `defaultExportFiles?: readonly string[]`: each listed file must exist in the candidate and default-export a component (reuse `exportsComponent`/`defaultExportIsComponent` logic; return `${file}: must default-export a component`).
  - `buildNewAppPrompt(input: { name: string; prompt: string; layoutSource: string; themeSource: string | null; allowedImports: readonly string[]; installedPackages: readonly string[] }): string` — asks for complete initial app files using fenced blocks with `// file: <relative path>` markers; lists protected files it must not change (`package.json`, `app.json`, `babel.config.js`, `tsconfig.json`, `app/_layout.tsx`, `.gitignore`); allowed paths `app/index.tsx`, other `app/<route>.tsx`, `src/**`; imports only `react`, `react-native`, allowed imports, installed packages, or relative candidate files; every route file default-exports a component; no navigation props/route params; use the theme module if present; return only code blocks.
  - `generateNewApp(input: { dir: string; name: string; prompt: string; swipeVersion: string; deps: NewAppDeps & { readFile: (path: string) => string | null; writeFile: (path: string, content: string) => void; removeFile?: (path: string) => void }; ask: AskFn; now?: () => number }): Promise<{ ok: true; files: string[]; reply: string } | { ok: false; reason: string }>`

- [ ] **Step 1: Write failing tests**

`generateValidation.spec.ts`: `defaultExportFiles` rejects a file without default export, accepts a default-exported function/arrow component.

`newAppGenerate.spec.ts`:
```ts
const VALID_REPLY = [
  '```tsx',
  '// file: app/index.tsx',
  "import { View, Text } from 'react-native';",
  "export default function HomeScreen() { return <View><Text>Hi</Text></View>; }",
  '```',
  '```tsx',
  '// file: src/components/Stat.tsx',
  "import { Text } from 'react-native';",
  "export function Stat({ label }: { label: string }) { return <Text>{label}</Text>; }",
  '```',
].join('\n');
it('builds a prompt with protected paths, allowed imports and the scaffold layout', () => {});
it('writes validated generated files over the scaffold and returns their paths', async () => {});
it('rejects a reply that edits a protected file and writes nothing', async () => {});
it('rejects a reply with a disallowed import or compile error, naming the file and reason', async () => {});
it('requires app/index.tsx and a default export in every route file', async () => {});
it('rolls back already-written files when a later write fails', async () => {});
```

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/server/src/newAppGenerate.spec.ts`
Expected: FAIL — module missing / `defaultExportFiles` unsupported.

- [ ] **Step 3: Implement**

Extend `validateGeneratedFiles` with `defaultExportFiles`. In `newAppGenerate.ts`, read `app/_layout.tsx`, `src/theme.ts`, `package.json` (installed packages from dependencies+devDependencies, plus scaffold imports); call `ask(prompt, 'new-app')`; parse with `parseCandidateFiles(reply, 'app/index.tsx')`; reject any candidate path in the protected set or outside `app/` and `src/`; validate with `validateGeneratedFiles({ files, mainFile: 'app/index.tsx', allowedImports: ['expo-router', 'expo-status-bar', 'react', 'react-native', ...layoutImports], installedPackages, existingFiles: ['app/_layout.tsx', 'src/theme.ts'], defaultExportFiles: files.filter(f => f.relativeFile.startsWith('app/')).map(f => f.relativeFile) })`. Extract one shared `writeFilesWithRollback(files, { writeFile, removeFile, readFile })` helper (keep `previous` content of each overwritten file, on failure restore previous and delete newly created files) and use it for both the Task 2 scaffold writes and this generation write; add a scaffold rollback test (a later write fails → earlier files removed/restored). Return files written and reply (for logs/tests).

- [ ] **Step 4: Run tests to verify pass**

Run: `bun test packages/swipe/server/src/newAppGenerate.spec.ts packages/swipe/server/src/generateValidation.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/newAppGenerate.ts packages/swipe/server/src/newAppGenerate.spec.ts packages/swipe/server/src/generateValidation.ts packages/swipe/server/src/generateValidation.spec.ts
git commit -m "feat(server): generate initial app files from a prompt"
```

---

### Task 4: Wire generation into `new` and commit the generated app

**Files:**
- Modify: `packages/swipe/server/src/newApp.ts`, `packages/swipe/server/src/cli.ts`
- Test: `packages/swipe/server/src/newApp.spec.ts`, `packages/swipe/server/src/cli.spec.ts`

**Interfaces:**
- Consumes: `generateNewApp` (Task 3), `createNewApp` (Task 2).
- Produces:
  - `createNewApp` gains `prompt?: string` path: after scaffold (and install/git scaffold commit), when `prompt` is set, calls `generateNewApp` with `deps.ask`; on success commits generated files (`git add -A && git commit -m "feat: generate initial app"`) and returns `{ ok: true, files: [...scaffold, ...generated], generated: string[], installed, nextSteps }`; on generation failure returns `{ ok: false, error: 'Could not generate the app: <reason>. The scaffold is in <dir>; fix the issue or run npx expo-swipe new again without a prompt.' }` leaving scaffold intact. If `ask` is missing, returns an error telling the user to run with the server CLI.
  - CLI `new` prints `Generated <n> files` and next steps; exit 1 on generation failure.
  - Dry run with `--prompt` still writes nothing and prints the planned prompt call.

- [ ] **Step 1: Write failing tests**

```ts
it('generates and commits initial files when --prompt is given', async () => {
  // fake ask returns VALID_REPLY; run records npm install, git init/add/commit scaffold, git add/commit generated.
});
it('returns an error and keeps the scaffold when generation fails', async () => {});
it('dry run with --prompt does not call ask or write files', async () => {});
```
`cli.spec.ts`: `new my-app --prompt "..."` calls createNewApp with prompt; exit 1 prints the generation error.

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/server/src/newApp.spec.ts packages/swipe/server/src/cli.spec.ts`
Expected: FAIL — prompt ignored / ask not called.

- [ ] **Step 3: Implement**

Wire the prompt branch in `createNewApp`; pass `ask` from CLI runtime (`createNodeAsk` using the Nexus pool or `askNexus`; in CLI `new`, create an `AskFn` that uses `askNexus(prompt, { cwd: dir })` or a one-shot `claude` call from `nexus.ts`; no warm pool needed for one call). Print generated file paths and the two next-step commands. Update `NewAppDeps` docs and CLI help. Ensure `--no-install` still allows generation (validation uses package.json deps, not node_modules). Print the actual actions taken for real runs too (install ran/skipped, git committed/skipped with reason), not only the planned command list in dry runs.

- [ ] **Step 4: Run tests to verify pass**

Run: `bun test packages/swipe/server/src/newApp.spec.ts packages/swipe/server/src/cli.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/newApp.ts packages/swipe/server/src/cli.ts packages/swipe/server/src/newApp.spec.ts packages/swipe/server/src/cli.spec.ts
git commit -m "feat(cli): generate initial app from prompt in new command"
```

---

### Task 5: Docs, changelog and end-to-end check

**Files:**
- Modify: `README.md`, `packages/swipe/README.md`, `docs/USING-IN-YOUR-APP.md`, `CHANGELOG.md`
- Test: `npm run check:release`

- [ ] **Step 1: Document `new`**

In all three docs add "Create a new app from scratch": `npx expo-swipe new my-app --prompt "a habit tracker with today and stats screens"`, flags (`--no-install`, `--dry-run`, `--force`), what is scaffolded (Expo Router + SwipeProvider behind `__DEV__` + Babel plugin), that `npm install` runs by default, that the prompt is sent to Nexus, next steps (`cd my-app`, `npx expo start --ios`, `npx expo-swipe`), and that the new app supports Plan A's Add component / New screen flows. Update `CHANGELOG.md` following `RELEASING.md` after checking the registry and manifest version.

- [ ] **Step 2: Manual end-to-end check (not CI)**

With Nexus available: run `npx expo-swipe new scratch-app --prompt "a habit tracker with a today screen and a stats screen"` in the scratchpad; confirm `npm install` succeeds, `npx expo-swipe doctor` passes, `npx expo start --ios` opens the generated screen in Expo Go, and `git log` shows scaffold + generated commits. Delete the scratch app afterwards.

- [ ] **Step 3: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add README.md packages/swipe/README.md docs/USING-IN-YOUR-APP.md CHANGELOG.md
git commit -m "docs: document creating a new app from scratch"
```
