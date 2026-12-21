# New Screen + Insert Component MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a developer add a new component inside the selected component, or generate a new Expo Router screen, with live in-memory preview and atomic Keep, without leaving the running app.

**Architecture:** Server generates candidate TSX files with Nexus using the existing `// file:` fenced-block protocol, validates them with a shared `validateGeneratedFiles`, and for inserts edits the parent deterministically with an AST insertion. The client previews inserts by evaluating the new component module and swapping the parent in the registry, and previews new screens full-screen in a Swipe overlay. Keep writes files atomically with rollback.

**Tech Stack:** TypeScript strict, Babel parser/compiler (`@babel/parser`, existing `compileSource`), Node 20+, Bun tests, React Native client, existing Swipe server jobs/polling and Nexus pool.

**Spec:** `docs/superpowers/specs/2026-12-21-app-generation-design.md`

## Global Constraints

- No new npm dependency.
- Insert MVP: new component is self-contained with no props; inserted as `<Name />` as the last child of the selected component's root JSX element. New component may import only `react`, `react-native`, modules already imported by the parent (by package source), and the detected design-token module.
- New screen MVP: Expo Router apps only (`app/_layout.tsx` or `src/app/_layout.tsx`); one self-contained screen file exporting a default component; imports limited to `react`, `react-native`, and modules already imported by the root layout.
- Every generated path is validated with `resolveInsideRoot`; never overwrite an existing file on insert/new-screen Keep (409 instead); parent must be unchanged since generation (409).
- Model output is untrusted: validate before preview or write. Preview writes nothing; Discard resets preview; Keep is all-or-nothing (new file + parent rolled back on failure).
- Implementation ruling (Tasks 1–3): the validator and insert job also enforce a named export with no props for the added component, reject non-string `require(...)`/`import(...)`, and allow relative imports in the added component only when it sits in the same folder as the parent (the client require map is keyed by import string). Keep these stricter checks; Tasks 4–5 must match them.
- Branch stacking: this plan stacks on `feat/mobbin-inspiration` once that PR is open (or on updated `main` after it merges) so `PromptInspiration`/`inspirationLines`/`parseInspiration` come from Mobbin, not a copied block.
- Before every commit run from repo root: `npm test`, `npm run typecheck`, `npm run check:pack`, `npm run check:release`. Conventional Commits; no AI tool names or co-author lines.

## Review Focus

- Generated component imports a module the parent does not import: validation rejects it before preview, and the client never fails evaluation with "unavailable module".
- Parent has early returns, conditional JSX, or a non-JSX return: insert AST edit rejects with a clear reason instead of corrupting the file.
- New target file already exists or appears between generation and Keep, or parent changes: Keep returns 409 and writes neither file.
- Write fails partway through insert Keep (new file written, parent rename fails): rollback removes the new file and leaves parent unchanged.
- New screen requested in a React Navigation or bare app: clear 400/UI message, no file written; in an Expo Router app Keep writes only under the detected router directory.

---

### Task 1: Candidate file parsing and shared generation validation

**Files:**
- Create: `packages/swipe/server/src/candidateFiles.ts`, `packages/swipe/server/src/generateValidation.ts`
- Modify: `packages/swipe/server/src/appJobs.ts` (use/re-export `parseCandidateFiles`)
- Test: `packages/swipe/server/src/candidateFiles.spec.ts`, `packages/swipe/server/src/generateValidation.spec.ts`

**Interfaces:**
- Consumes: `compileSource`, `parseProgram`, `checkModuleContract` from `./extract`; `hookSignature` from `../../shared/hookSignature`; existing `parseCandidateFiles` behavior in `appJobs.ts`.
- Produces:
  - `type CandidateFile = { relativeFile: string; source: string }`
  - `parseCandidateFiles(reply: string, defaultRelativeFile: string): CandidateFile[] | string` (moved from `appJobs.ts`; `appJobs.ts` re-exports it)
  - `type GeneratedFile = { relativeFile: string; source: string }`
  - `type GeneratedValidation = { ok: true; compiled: Record<string, string> } | { ok: false; reason: string }`
  - `validateGeneratedFiles(input)` with the exact shape in the shared spec.

- [ ] **Step 1: Write failing tests**

`candidateFiles.spec.ts`: fenced blocks with `// file:` before and inside the fence; unmarked single block uses default path; duplicate/empty/invalid path returns error string; no blocks returns trimmed reply.

`generateValidation.spec.ts`:
```ts
it('accepts a new component file that imports only react/react-native and exports the requested name', () => {});
it('rejects traversal, absolute paths, node_modules, non-tsx/json extensions and over-limit files', () => {});
it('rejects an import not in allowedImports/installedPackages or a relative import outside the project', () => {});
it('allows relative imports to another candidate file or an existing project file', () => {});
it('rejects a new component file that does not export the requested component name', () => {});
it('preserves the parent module contract and hook signature when parent is given', () => {
  // changing export default to named, dropping another export, or adding a hook -> rejected.
});
```

- [ ] **Step 2: Run tests to confirm they fail**

Run: `bun test packages/swipe/server/src/candidateFiles.spec.ts packages/swipe/server/src/generateValidation.spec.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

Move `parseCandidateFiles` and its helpers from `appJobs.ts` into `candidateFiles.ts`; import and re-export it in `appJobs.ts` so existing tests stay green. Implement `validateGeneratedFiles` as a pure function over strings (no fs), using `compileSource` for compile checks and `parseProgram` for imports/exports/contracts. Return the first clear reason string with the file name prefix for per-file failures.

- [ ] **Step 4: Run tests and existing app job tests**

Run: `bun test packages/swipe/server/src/candidateFiles.spec.ts packages/swipe/server/src/generateValidation.spec.ts packages/swipe/server/src/appJobs.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/candidateFiles.ts packages/swipe/server/src/candidateFiles.spec.ts packages/swipe/server/src/generateValidation.ts packages/swipe/server/src/generateValidation.spec.ts packages/swipe/server/src/appJobs.ts
git commit -m "feat(server): add shared generated-file validation"
```

---

### Task 2: Deterministic insert edit

**Files:**
- Create: `packages/swipe/server/src/insertComponent.ts`
- Test: `packages/swipe/server/src/insertComponent.spec.ts`

**Interfaces:**
- Consumes: `parseProgram` from `./extract`; Babel types.
- Produces:
  - `insertComponentIntoParent(input: { parentSource: string; parentName: string; childName: string; importPath: string }): { ok: true; source: string } | { ok: false; reason: string }`
  - `relativeImportPath(fromFile: string, toFile: string): string` (POSIX, `./` or `../` prefix, extension stripped for `.tsx/.ts`)
  - `componentNameForFile(relativeFile: string): string` (basename without extension, PascalCase-safe validation `/^[A-Z][A-Za-z0-9]*$/`)

- [ ] **Step 1: Write failing tests**

```ts
it('appends <Child /> as the last child of the parent root JSX element', () => {
  // export function Card() { return <View><Text>hi</Text></View>; }
  // -> <View><Text>hi</Text><Child /></View> and import added.
});
it('expands a self-closing root JSX element and supports fragments', () => {});
it('does not duplicate an existing import of the child', () => {});
it('rejects a parent with multiple returns, conditional root JSX, or no JSX root', () => {});
it('keeps the parent module contract and hook signature', () => {});
it('computes POSIX relative import paths and component names', () => {});
```

- [ ] **Step 2: Run test to confirm fail**

Run: `bun test packages/swipe/server/src/insertComponent.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Parse with `parseProgram`; find the exported component named `parentName` (default or named export, reuse resolution rules from `extract.ts`). Require exactly one `ReturnStatement` whose argument is a JSXElement/JSXFragment (after unwrapping parentheses). Insert `<ChildName />` before the closing tag (or expand `<X />` to `<X><ChildName /></X>`; for fragments, before `</>`). Insert `import { ChildName } from '<importPath>';` after the last import or at top. Verify the result parses and that `checkModuleContract`/`hookSignature` are unchanged before returning ok.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test packages/swipe/server/src/insertComponent.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/insertComponent.ts packages/swipe/server/src/insertComponent.spec.ts
git commit -m "feat(server): add deterministic component insertion edit"
```

---

### Task 3: Insert job, prompt, routes and multi-file Keep

**Files:**
- Create: `packages/swipe/server/src/insertJob.ts`
- Modify: `packages/swipe/server/src/prompt.ts`, `packages/swipe/server/src/server.ts`, `packages/swipe/server/src/redesign.ts`
- Test: `packages/swipe/server/src/insertJob.spec.ts`, `packages/swipe/server/src/insertServer.spec.ts`

**Interfaces:**
- Consumes: `validateGeneratedFiles` (Task 1), `insertComponentIntoParent`, `relativeImportPath` (Task 2), `DIRECTIONS`, `AskFn`, `startRedesignJob` patterns, `writeFileAtomic`, `resolveInsideRoot`.
- Produces:
  - `buildInsertPrompt(input: { parentName: string; parentSource: string; componentName: string; componentFile: string; complaint: string; allowedImports: readonly string[]; tokenLines?: readonly string[]; referenceNotes?: string; inspiration?: PromptInspiration; direction: string }): string`
  - `type InsertRequest = { relativeFile: string; name: string; signature: string; allowedImports: string[]; complaint: string; componentName: string; componentFile?: string; image?: NexusImage; referenceNotes?: string; inspiration?: PromptInspiration }`
  - `type InsertVersionEvent = VersionEvent & { added: { relativeFile: string; name: string; source: string; code: string; importSource: string } }` (server version payload; client type mirrors it)
  - `POST /insert` body = `InsertRequest`; validates `componentName` `/^[A-Z][A-Za-z0-9]*$/`. `componentFile` defaults to `src/components/<Name>.tsx` when the parent is under `src/` or a `src/` directory exists, otherwise `components/<Name>.tsx` at the project root (never under `app/`); it must be inside root and not exist; parent inside root; returns `{ jobId }`.
  - Job produces four versions; each candidate is validated and inserted; version `code`/`source`/`name` are the parent after insertion, `added` is the new component.
  - `POST /keep` handles insert jobs: verifies parent unchanged and new file still absent (409 otherwise), writes new file + parent atomically with rollback, returns `{ file: parentRelative, files: [parentRelative, addedRelative], diff }`; PR mode records both files.

- [ ] **Step 1: Write failing tests**

`insertJob.spec.ts`: prompt includes parent source, component name/file, allowed imports, tokens, inspiration; each direction's reply is validated, inserted, and returned; a reply that drops parent exports or uses a disallowed import is dropped and counted; a parent with an unsupported shape drops with a reason.

`insertServer.spec.ts`:
```ts
it('rejects an invalid component name, escaping componentFile, existing componentFile, or unknown parent with 400/404', async () => {});
it('streams four insert versions with parent and added files', async () => {});
it('keeps the parent and new file atomically and returns a combined diff', async () => {});
it('returns 409 if the parent changed or the new file appeared before Keep', async () => {});
it('rolls back the new file when the parent write fails', async () => {});
```

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/server/src/insertJob.spec.ts packages/swipe/server/src/insertServer.spec.ts`
Expected: FAIL — routes/modules missing.

- [ ] **Step 3: Implement**

Add `buildInsertPrompt` to `prompt.ts` (asks for only the complete new component TSX, no markdown fences; states allowed imports, no props, no hooks restriction, token and inspiration rules; copy the pattern-not-copy inspiration lines). In `redesign.ts` extend `VersionEvent` with optional `added` fields (client mirrors). In `insertJob.ts` create a job with four parallel asks, validation via `validateGeneratedFiles` (`newComponentName`, parent contract/signature), insertion, compiled parent via `compileSource`; expose `snapshot`/`waitForVersions` compatible with the existing `/jobs/:id` polling. Register `POST /insert` and extend `handleKeep` for `entry.kind === 'insert'` with the atomic two-file write/rollback (reuse the temp+rename pattern from the app multi-file Keep). Update existing `RedesignRequest`/job types only additively.

- [ ] **Step 4: Run tests to verify pass**

Run: `bun test packages/swipe/server/src/insertJob.spec.ts packages/swipe/server/src/insertServer.spec.ts packages/swipe/server/src/server.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/insertJob.ts packages/swipe/server/src/insertJob.spec.ts packages/swipe/server/src/insertServer.spec.ts packages/swipe/server/src/prompt.ts packages/swipe/server/src/redesign.ts packages/swipe/server/src/server.ts
git commit -m "feat(server): add insert-component generation and keep"
```

---

### Task 4: Client insert preview and Scope panel UI

**Files:**
- Create: `packages/swipe/client/src/insertClient.ts`, `packages/swipe/client/src/InsertPanel.tsx`
- Modify: `packages/swipe/client/src/redesignClient.ts` (VersionPayload `added` field), `packages/swipe/client/src/SwipeProvider.tsx` (evaluate added module in `prepareVersion`), `packages/swipe/client/src/RedesignPanel.tsx` (render InsertPanel in Scope when a component is selected)
- Test: `packages/swipe/client/src/insertClient.spec.ts`, `packages/swipe/client/src/redesignClient.spec.ts`

**Interfaces:**
- Consumes: `VersionPayload`/`streamRedesign` polling pattern, `evaluateModule`/`evaluateComponent`/`buildRequireMap`, `baseModules`, `registry` (`swapComponent`, `resetComponent`), `keepVersion`, `fetchSwipeToken`, `previewState` reducer, `SwipeMeta`.
- Produces:
  - `type InsertAddedPayload = { relativeFile: string; name: string; source: string; code: string; importSource: string }`
  - `type InsertVersionPayload = VersionPayload & { added: InsertAddedPayload }`
  - `startInsert(serverUrl, input: { relativeFile; name; signature; allowedImports; complaint; componentName; componentFile?; image?; referenceNotes?; inspiration? }, fetchFn?, token?): Promise<string>` (POST `/insert`)
  - `streamInsert(input, options?): AsyncGenerator<StreamEvent>` (reuses polling; version payloads carry `added`)
  - `evaluateInsertVersion(meta, version, baseModulesFn): SwipeImpl` (seeds the base module map with `version.tokenModule` when present, exactly like `prepareVersion`; evaluates added module with `buildRequireMap(meta.imports, base)`, adds `added.importSource` to a map, evaluates parent `version.code` with that map, returns parent impl)
  - `InsertPanel` props: `{ meta: SwipeMeta; serverUrl: string; metroOrigin: string | null; prepareVersion: (meta, version) => Promise<SwipeImpl | null>; onDismiss: () => void; onKeptChange?: (kept: boolean) => void }`; the form shows the resolved destination path and accepts an optional `componentFile` override (`testID="insert-file"`).

- [ ] **Step 1: Write failing tests**

`insertClient.spec.ts`: posts `/insert` with auth header and body; stream yields plan/versions; errors surface server messages and call pairing rejection on 401; `evaluateInsertVersion` resolves the added module under its import source and returns the parent component; a version with `tokenModule` resolves the token import in the added component; missing `added` throws.

`redesignClient.spec.ts`: `VersionPayload` accepts `added` and keeps existing payloads unchanged.

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/client/src/insertClient.spec.ts packages/swipe/client/src/redesignClient.spec.ts`
Expected: FAIL — module/field missing.

- [ ] **Step 3: Implement**

`insertClient.ts` mirrors `appClient.ts`/`redesignClient.ts` with `/insert`; `evaluateInsertVersion` builds `base` map, evaluates `added.code` with base require map, creates a require map that returns that module for `added.importSource`, then evaluates parent `version.code` with `evaluateComponent` and the parent `meta.name`. In `SwipeProvider.prepareVersion`, if `version.added` is present, use `evaluateInsertVersion` for the impl before probing (keep existing probe/restore path). `InsertPanel` uses `previewState`/strip styles consistent with RedesignPanel: form with component name input (`testID="insert-name"`, default `NewComponent`), description input (`testID="insert-description"`), Send (`testID="insert-send"`), status/error; on versions, swap parent via `swapComponent(meta.id, impl, \`insert:${index}\`)`, strip with Keep (`keepVersion`) and Discard (`resetComponent`); on unmount/discard reset parent. Render it inside Scope content when a component is selected and the user taps `Add component` (`testID="scope-add-component"`), not in Whole-app mode.

- [ ] **Step 4: Run tests and manual check**

Run: `bun test packages/swipe/client/src/insertClient.spec.ts packages/swipe/client/src/redesignClient.spec.ts && npm run typecheck`
Expected: PASS.
Manual (not CI): in the example app, select ProductCard, Scope → Add component, enter `PromoBanner` and "a small promo banner with a countdown", send; four versions appear live inside the card; Keep writes `src/components/PromoBanner.tsx` and `ProductCard.tsx`; git diff shows both; Discard leaves files untouched.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/client/src/insertClient.ts packages/swipe/client/src/insertClient.spec.ts packages/swipe/client/src/InsertPanel.tsx packages/swipe/client/src/redesignClient.ts packages/swipe/client/src/redesignClient.spec.ts packages/swipe/client/src/SwipeProvider.tsx packages/swipe/client/src/RedesignPanel.tsx
git commit -m "feat(client): add insert-component preview and panel"
```

---

### Task 5: New screen generation server and Keep

**Files:**
- Create: `packages/swipe/server/src/screenJob.ts`
- Modify: `packages/swipe/server/src/prompt.ts`, `packages/swipe/server/src/server.ts`
- Test: `packages/swipe/server/src/screenJob.spec.ts`, `packages/swipe/server/src/screenServer.spec.ts`

**Interfaces:**
- Consumes: `validateGeneratedFiles`, `resolveInsideRoot`, `findRootComponent`/router detection, `readInstalledPackages`, `compileSource`, `writeFileAtomic`.
- Produces:
  - `type ScreenRequest = { prompt: string; route: string; image?: NexusImage; referenceNotes?: string; inspiration?: PromptInspiration }`
  - `findRouterRoot(root: string, exists: (path: string) => boolean): { dir: 'app' | 'src/app'; layoutFile: string } | null`
  - `buildScreenPrompt(input: { appName: string; layoutSource: string; allowedImports: readonly string[]; route: string; prompt: string; direction: string; tokenLines?: readonly string[]; referenceNotes?: string; inspiration?: PromptInspiration }): string`
  - `POST /generate/screen` body = `ScreenRequest`; validates route `/^[a-z0-9][a-z0-9-]*$/`; requires Expo Router (`findRouterRoot`); target `${dir}/${route}.tsx` must not exist; allowed imports = root layout's package imports + react/react-native; returns `{ jobId }`; four versions, each one compiled/source screen file exporting a default component.
  - `POST /keep` handles `entry.kind === 'screen'`: verifies target still absent (409), writes the route file atomically, returns `{ file: relativeFile, diff }`; PR mode records it.

- [ ] **Step 1: Write failing tests**

`screenJob.spec.ts`: router detection for `app/_layout.tsx`, `src/app/_layout.tsx`, and neither; prompt includes layout source, allowed imports, route, direction, inspiration rules; candidate must export a default component and use allowed imports; invalid replies dropped and counted.

`screenServer.spec.ts`:
```ts
it('rejects a non-Expo-Router app with a clear 400 message and writes nothing', async () => {});
it('rejects an invalid route slug, existing route file, or missing prompt with 400', async () => {});
it('streams four screen versions with compiled code', async () => {});
it('keeps the new route file and returns its diff', async () => {});
it('returns 409 if the route file appeared before Keep', async () => {});
```

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/server/src/screenJob.spec.ts packages/swipe/server/src/screenServer.spec.ts`
Expected: FAIL — modules/routes missing.

- [ ] **Step 3: Implement**

Before adding `screenJob`, extract the duplicated four-direction job polling/waiting logic from `appJobs.ts`, `redesign.ts` and `insertJob.ts` into one shared `jobRunner.ts` (existing specs are the safety net; commit separately or fold into Task 5's commit). Then `findRouterRoot` checks `app/_layout.tsx` then `src/app/_layout.tsx`; `screenJob.ts` runs four parallel asks with `buildScreenPrompt` (complete TSX screen, default export, self-contained, no navigation props/route params, allowed imports, inspiration as patterns not copy), validates via `validateGeneratedFiles` with `mainFile = target`, `newComponentName` matching the generated default component name (derive from route: PascalCase + `Screen`), and returns `VersionEvent` with `code`/`source`/`name` set to the screen. Register the route next to `/insert`; extend `handleKeep` for `kind: 'screen'` with absent-file check and atomic write; git diff with `git add -N` for new files (existing `gitDiff` handles untracked).

- [ ] **Step 4: Run tests to verify pass**

Run: `bun test packages/swipe/server/src/screenJob.spec.ts packages/swipe/server/src/screenServer.spec.ts packages/swipe/server/src/server.spec.ts`
Expected: PASS.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/server/src/screenJob.ts packages/swipe/server/src/screenJob.spec.ts packages/swipe/server/src/screenServer.spec.ts packages/swipe/server/src/prompt.ts packages/swipe/server/src/server.ts
git commit -m "feat(server): add new-screen generation and keep"
```

---

### Task 6: Client new-screen preview and Whole-app action

**Files:**
- Create: `packages/swipe/client/src/screenClient.ts`, `packages/swipe/client/src/ScreenPanel.tsx`
- Modify: `packages/swipe/shared/app.ts`, `packages/swipe/client/src/appClient.ts`, `packages/swipe/client/src/SwipeProvider.tsx`, `packages/swipe/client/src/AppPanel.tsx` (or `RedesignPanel.tsx` where Whole-app actions are rendered)
- Test: `packages/swipe/client/src/screenClient.spec.ts`, `packages/swipe/client/src/appClient.spec.ts`

**Interfaces:**
- Consumes: `streamAppJob` polling pattern, `evaluateComponent`/`buildRequireMap`/`baseModules`, `layoutMeta` imports, `keepVersion`.
- Produces:
  - `APP_ACTIONS` gains `'Screen'` (label "New screen").
  - `startScreen(serverUrl, payload: { prompt: string; route: string }, fetchFn?, token?): Promise<string>` (POST `/generate/screen`); `streamScreen(...)` yields `StreamEvent`s.
  - `ScreenPanel` props: `{ layoutMeta: SwipeMeta | null; serverUrl: string; metroOrigin: string | null; onDismiss: () => void; onKeptChange?: (kept: boolean) => void }`; form (`testID="screen-route"`, `testID="screen-prompt"`, `testID="screen-send"`); evaluates each version with `buildRequireMap(layoutMeta.imports, baseModules())`; renders the selected screen full-screen inside the Swipe overlay with a fixed strip (Keep calls `keepVersion`, Discard resets state); errors show server message.

- [ ] **Step 1: Write failing tests**

`screenClient.spec.ts`: posts `/generate/screen` with auth header; streams versions; surfaces 400 "Expo Router" error; 401 calls pairing rejection. `appClient.spec.ts`: APP_ACTIONS includes Screen; inspect/start routing unchanged for Theme/Navigation.

- [ ] **Step 2: Run tests to confirm fail**

Run: `bun test packages/swipe/client/src/screenClient.spec.ts packages/swipe/client/src/appClient.spec.ts`
Expected: FAIL — module/action missing.

- [ ] **Step 3: Implement**

Add `Screen` to `APP_ACTIONS` and the Whole-app action list in the Scope panel. `ScreenPanel` renders a full-screen absolute overlay (`StyleSheet.absoluteFill`) with the evaluated screen component and a bottom strip (reuse `previewState` and existing strip styles); route slug defaults to `new-screen`; Keep uses `keepVersion(serverUrl, jobId, index, fetch, token)`; after Keep show the route path `/slug` and a Close button. In `SwipeProvider`, wire the Screen action to `ScreenPanel` with the existing `layoutMeta`.

- [ ] **Step 4: Run tests and manual check**

Run: `bun test packages/swipe/client/src/screenClient.spec.ts packages/swipe/client/src/appClient.spec.ts && npm run typecheck`
Expected: PASS.
Manual (not CI): in a fresh Expo Router app, open Swipe → Scope → Whole app → New screen, route `promo`, prompt "a full-screen promo page with a headline, three feature rows and a primary button"; four full-screen versions preview; Keep writes `app/promo.tsx`; open `/promo` in the app; Discard writes nothing. In the React Navigation example app the action shows the server's Expo Router message.

- [ ] **Step 5: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add packages/swipe/client/src/screenClient.ts packages/swipe/client/src/screenClient.spec.ts packages/swipe/client/src/ScreenPanel.tsx packages/swipe/client/src/appClient.ts packages/swipe/client/src/appClient.spec.ts packages/swipe/shared/app.ts packages/swipe/client/src/SwipeProvider.tsx packages/swipe/client/src/AppPanel.tsx packages/swipe/client/src/RedesignPanel.tsx
git commit -m "feat(client): add new-screen preview and action"
```

---

### Task 7: Docs and changelog

**Files:**
- Modify: `README.md`, `packages/swipe/README.md`, `docs/USING-IN-YOUR-APP.md`, `CHANGELOG.md`
- Test: `npm run check:release`

- [ ] **Step 1: Document the two MVP flows**

In `docs/USING-IN-YOUR-APP.md` add "Add a component" (Scope → Add component, self-contained component, inserted as last child, Keep writes both files, Discard writes nothing, conflict rules) and "New screen (Expo Router)" (Scope → Whole app → New screen, full-screen preview, Keep writes route file, React Navigation unsupported in this MVP). Update both READMEs with one-paragraph summaries and update `CHANGELOG.md` following `RELEASING.md` after checking the registry and manifest version.

- [ ] **Step 2: Gates and commit**

```bash
npm test && npm run typecheck && npm run check:pack && npm run check:release
git add README.md packages/swipe/README.md docs/USING-IN-YOUR-APP.md CHANGELOG.md
git commit -m "docs: document new screen and insert component flows"
```
