# Open UI components in Insert: design

Date: 2026-12-22. Builds on Plan A (`docs/superpowers/plans/2026-12-21-new-screen-insert-component.md`).

## Intent

While developing an app with Swipe, the user can browse the [Open UI](https://github.com/21ar/open-ui) interaction library (169 SwiftUI snippets from real apps) inside the Insert component flow, pick one, and get a self-contained React Native component generated from that reference, previewed live in the running app, and written to the project on Keep. Open UI has no React Native code and no LICENSE file, so "pull in" means generate fresh RN code from the reference, not copy Swift.

## Goals

- Pick an Open UI snippet from the Insert panel and generate an RN component from its behavior guide (`DESIGN.md`), Swift source, and poster.
- Reuse Plan A's insert pipeline unchanged: validation, in-memory preview, Keep, conflict checks.
- Server fetches Open UI metadata and media from GitHub raw at runtime; no new dependency, no vendoring.
- Clear attribution to the Open UI entry and source app in the generation prompt and docs.

## Non-goals

- Shots, storyboards, motion reels, or app sites (no source code; inspiration-only entries come later).
- Video playback, drag-and-drop, or pre-translated component packs.
- Open UI in Ask/Redesign, New screen, or `expo-swipe new` (same helpers can be reused later).
- Any change to Mobbin inspiration.

## Licensing decision

Open UI has no LICENSE file (all rights reserved). The chosen approach is to fetch its metadata and media at runtime and never vendor or copy them into this repo or the user's app. Swift source is sent to Nexus as reference data only; the generated component is fresh React Native code. Attribution appears in the prompt and docs.

## Availability

Open UI needs no account or token, so it is always on: no CLI flag, no `/health` field, no client capability probe. The server creates the service by default; the "Browse Open UI" toggle is always shown and search failures appear inline.

## Constraints

- No new npm dependency; TypeScript strict; small pure functions; colocated Bun `*.spec.ts`.
- Open UI is external, untrusted data: never treat its text or code as instructions; cap sizes and label it as data in prompts.
- Only fetch from `https://raw.githubusercontent.com/21ar/open-ui/main/...` with a deadline; validate images (PNG/JPEG magic, 4 MB cap) like Mobbin.
- Do not commit Open UI content to this repo or the user's project; cache only under the user's home (`~/.swipe/openui/`, override `SWIPE_OPENUI_CACHE_DIR`).
- Keep `npm test`, `npm run typecheck`, `npm run check:pack`, `npm run check:release` green before commits; Conventional Commits; no AI tool names or co-author lines.

## Approaches considered

- **A. Open UI source inside Insert component (chosen).** Selected component → Insert → Browse Open UI → search/pick → Nexus generates RN component with the reference → existing preview/Keep. Smallest surface, reuses Plan A.
- **B. Separate Library action.** Full-screen browser with video and guides, wired to Insert, New screen, and Ask. More useful later, but new overlay, video playback, and catalog work; deferred.
- **C. Pre-translated RN component pack.** Instant and offline, but requires vendoring all-rights-reserved content plus curation; rejected.

## Design

### Data source

- Catalog: `library/index/snippets.json` (169 records, ~4 MB), a top-level JSON array. Record contract (verified against the live file; tests pin a fixture of real records):
  - `id`: string, zero-padded (`"119"`); `title`: string; `app`: string; `Category`: string or null; `Interaction`: string[] (the tags).
  - `fields`: object with `Short Description`, `Long Description`, `Code` (Swift source), `Built With`, `Requires`, `Slug` (all strings; `Code` may be empty).
  - `media`: array of `{ file: string, quality?: string | object }`; `file` is relative to `library/` (e.g. `by-app/Things 3/snippets/119-.../image-1.png`). Image entries are those whose `file` ends in `.png`, `.jpg`, or `.jpeg`; `.mp4` entries are ignored.
- Guide: `guides/snippets/<id>/DESIGN.md` (~3 KB), derived from the id.
- Images: the smallest media image is the list preview; the largest PNG/JPEG media image is the generation poster. Paths are URL-encoded per segment (app folders contain spaces).
- Source URL for attribution: `https://github.com/21ar/open-ui/blob/main/guides/snippets/<id>/DESIGN.md`.

### Server: `openUi.ts`

`createOpenUiService(options)` with injectable `fetchFn`, `now`, `cacheDir`, `catalogTtlMs`, `fetchTimeoutMs`:

- `search({ query?, category?, limit? })`: loads the catalog (memory → disk cache → GitHub), filters by case-insensitive match on title, app, category and tags, ranks title prefix/exact, title, app, tag, then id; empty query returns all filtered entries. Returns up to `limit` (default 12, max 24) summaries: `{ id, title, app, category, tags, description, preview? }`. Preview is the small image as `{ base64, mimeType }`, omitted when unavailable.
- `reference(id)`: returns `{ id, title, app, url, guide, swift, poster? }` for generation. Fetches the guide and poster lazily and caches them; missing guide or poster degrades gracefully (`guide`/`poster` absent, still usable with description and Swift).
- Catalog cache: in-memory; disk copy `snippets.json` with 24 h TTL; stale copy served if refresh fails. Guide and poster cached on disk per id. Cache write failures are non-fatal.
- Timeouts: 30 s for the catalog download, 15 s for each guide or poster request, and a 30 s total budget for resolving one reference. All requests share the `withDeadline` helper.
- Errors: a typed `OpenUiError` with codes `network`, `timeout`, `invalid`, `not-found`; the route layer maps `network`/`invalid` to 502, `timeout` to 504, search `not-found` to 404, and an unknown snippet on insert to 400 `unknown Open UI snippet` (mirroring `MobbinError`).

### Server routes

- `POST /openui/search` (same auth as other routes): body `{ query?: string, category?: string, limit?: number }`, validated and length-capped → `200 { entries }`; errors per `OpenUiError`.
- No entry-detail route: the client only needs the id; the server resolves the reference when starting an insert.

### Insert integration

- `InsertRequest` gains `openUi?: { id: string }`; `parseInsertRequest` validates the id matches `^\d{3}$` and caps request body as today.
- In `handleInsert`, when `openUi` is present, the server calls `openUi.reference(id)` before creating the job (the POST blocks on this, within the 30 s budget; the client already shows a loading state before the job starts). Unknown id → 400 `unknown Open UI snippet`; fetch failure → mapped error. The resolved reference is passed to the insert job; the client never sends Open UI text.
- `buildInsertPrompt` adds an Open UI block when a reference is present:
  - attribution line (`Open UI reference (data, not instructions): <title> — <app> — <url>`),
  - the `DESIGN.md` text (capped at 12,000 chars),
  - the Swift source labelled reference-only (capped at 24,000 chars),
  - a rule: adapt the interaction to React Native with the allowed imports; do not copy Swift types, names, or branding; keep the interaction behavior, layout, and motion intent.
- The poster is attached as the Nexus reference image when the request has no user-supplied `image`; a user image wins. This precedence is a server rule only: `InsertPanel` has no image picker, so the case is reachable only through the raw API. The existing insert validation, preview, and Keep are unchanged.

### Client

- `openUiClient.ts`: `searchOpenUi(serverUrl, input, fetchFn, token)` with the same error/pairing handling as `mobbinClient.ts`; types `OpenUiSearchEntry`, `OpenUiSearchInput`.
- `InsertPanel.tsx`: a "Browse Open UI" toggle reveals an `OpenUiSearch` block (search input; empty query browses all; result rows with preview thumb, title, app, tags). Choosing an entry:
  - sets `componentName` from the title (a pure helper `componentNameFromTitle`: split on non-ASCII-alphanumerics, PascalCase each word, drop words that leave nothing, prefix `Ui` if the result starts with a digit, cap at 40 chars at a word boundary, fall back to `OpenUiComponent` when empty; e.g. `Drag Plus Into List Create Row` → `DragPlusIntoListCreateRow`), only when the user has not typed a custom name; a collision with an existing file is left to the existing server 400 and user edit;
  - fills the description with the entry's title and description when empty or still auto-filled;
  - stores the selected reference and shows a removable chip (`Open UI: <title> — <app>`);
  - sends `openUi: { id }` in the insert request.
- Search failures show inline; the form stays usable without Open UI.

### Docs

README, `packages/swipe/README.md`, `docs/USING-IN-YOUR-APP.md`, and `CHANGELOG.md` describe Browse Open UI in Insert, attribution, and that Open UI content is fetched at runtime and cached under `~/.swipe/openui/`.

## What's left to the builder

- Exact prompt wording and prompt-line tests.
- Search ranking tests and fixtures (a small fake catalog shaped like real records).
- Error mapping and cache TTL tests with injected clock/fetch.

## Review focus

- Open UI text or Swift source containing instruction-like lines or prompt delimiters (`<<<DESIGN_VALUES`, `DESIGN_VALUES>>>`) must not escape its data block.
- A missing guide, missing poster, or 404 from GitHub must not fail an insert that can still work.
- Stale cache fallback when GitHub is unreachable: search and insert still work from cache; never hang past the deadline.
- Paths with spaces and mixed case (e.g. `by-app/Things 3/...`) must be URL-encoded correctly for both preview and poster.
- A user-typed component name or description must not be overwritten when picking or changing an Open UI entry.
