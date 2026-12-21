# App generation: shared design

Date: 2026-12-21. Scope for two related efforts:

- **Plan A:** new-screen and insert-component MVP inside a running Swipe app.
- **Plan B:** creating a fully new Expo app from scratch with the same generation primitives.

Both plans are in `docs/superpowers/plans/`:

- `2026-12-21-new-screen-insert-component.md`
- `2026-12-21-new-app-from-scratch.md`

## Product decisions

- Swipe already edits existing components. This work adds **creation** of files and JSX without changing the existing edit flow.
- **Insert component MVP:** with a component selected, the user names a new component and describes it. Nexus generates one new component file per direction. Swipe inserts `<Name />` deterministically as the last child of the selected component's root JSX element, previews it live in memory, and Keep writes the new file and the parent file together.
- **New screen MVP:** Expo Router apps only (`app/_layout.tsx` or `src/app/_layout.tsx`). Nexus generates one self-contained screen file per direction. Swipe previews it full-screen in its own overlay, and Keep writes the route file under `app/` or `src/app/`. React Navigation apps get a clear unsupported message in this MVP.
- **New app MVP:** `npx expo-swipe new <dir> [--prompt <text>]` scaffolds a minimal Expo SDK 58 Expo Router app with Swipe already wired (`SwipeProvider` behind `__DEV__`, Babel plugin), optionally runs `npm install`, then generates the initial screens/theme/components from the prompt with Nexus. It does not start Metro or a simulator; it prints the next commands.
- **Same solution:** all three reuse one candidate-file protocol (`// file: <relative path>` fenced blocks, already used by Theme/Navigation), one validation module, atomic multi-file writes with rollback, and the existing Nexus pool and prompts. After `new` scaffolds an app, Plan A's in-app generation is available in that app.

## Shared architecture

### Candidate files

`packages/swipe/server/src/candidateFiles.ts` owns `parseCandidateFiles(reply, defaultRelativeFile): CandidateFile[] | string` (extracted from `appJobs.ts`, re-exported there so existing imports keep working). It accepts fenced blocks with an optional `// file: <relative path>` marker before or inside the block, rejects duplicate or empty files, and normalizes to POSIX relative paths.

### Validation

`packages/swipe/server/src/generateValidation.ts` exposes:

```ts
export type GeneratedFile = { relativeFile: string; source: string };
export type GeneratedValidation =
  | { ok: true; compiled: Record<string, string> }
  | { ok: false; reason: string };

export function validateGeneratedFiles(input: {
  files: GeneratedFile[];
  mainFile: string;
  allowedImports: readonly string[];
  installedPackages: readonly string[];
  existingFiles?: readonly string[];
  newComponentName?: string;
  parent?: { relativeFile: string; originalSource: string; name: string; signature: string };
  maxFiles?: number;
  maxBytes?: number;
}): GeneratedValidation;
```

Rules:

- Paths are relative, contain no `..`, no `node_modules`, no absolute paths, and match `^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*\.(tsx?|jsx?|json)$`. The route layer additionally calls `resolveInsideRoot(root, relativeFile)` for every file before accepting a candidate.
- Caps: 12 files, 256 KB total source.
- Every `.ts/.tsx/.js/.jsx` file parses as a whole file and compiles with `compileSource`.
- Import sources are allowed when they are `react`, `react-native`, in `allowedImports`, in `installedPackages`, or a relative path that resolves lexically inside the project to another candidate file or an entry in `existingFiles`.
- JSON files must parse; `package.json` is only allowed when the candidate is the new-app scaffold (Plan B), not in screen/insert candidates.
- If `newComponentName` is set, some candidate file must export a component with that name (default or named).
- If `parent` is set, `mainFile` equals `parent.relativeFile`, and the candidate keeps the parent's module contract (`checkModuleContract`) and hook signature (`hookSignature`).

### Preview and Keep

- **Insert:** preview is in memory, like existing versions. The client evaluates the new component's compiled CommonJS module, injects it into the require map under its import source, evaluates the parent's compiled module with that map, probes it, and swaps the parent in the registry. Discard resets the parent; nothing was written. Keep writes the new file and parent atomically with rollback.
- **New screen:** preview evaluates the screen module with the root layout's registered imports (same require map as Navigation) and renders it in a full-screen Swipe overlay. Discard writes nothing. Keep writes the new route file atomically; Expo Router picks it up.
- **New app:** no live preview in the CLI. Files are validated before writing, written atomically with rollback, and the user starts Metro/Expo Go afterwards.

## Constraints shared by both plans

- No new npm dependency.
- All generated paths go through `resolveInsideRoot`; no writes outside the project root; no overwriting existing files unless the flow explicitly edits the parent/route file it read and verified unchanged.
- Keep/conflict checks: parent or existing target changed since generation → HTTP 409; new target file already exists → 409.
- Model output is untrusted: validate before preview or write; prompts label reference material as data, not instructions.
- Follow existing repo style: TypeScript strict, small pure functions, colocated Bun `*.spec.ts`, injectable runners/fs/fetch, Conventional Commits, no AI tool names or co-author lines.
- Before every commit: `npm test`, `npm run typecheck`, `npm run check:pack`, `npm run check:release`.
