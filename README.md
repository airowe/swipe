# Swipe

Tap any component in your running Expo app, say what's wrong, and swipe through four live redesigns without losing your place. Keep one and it lands in your code as a clean diff.

![Swipe showing a live version of the product card with the compact swipe bar, quantity 2 and the gift note visible](docs/demo-checks/04-playful-and-compact.png)

More screenshots from each build stage are in [`docs/`](docs).

## Requirements

- macOS with Xcode and an iOS simulator (built and tested on an iPhone 18 Pro simulator, iOS 27.2)
- Node.js 20 or newer and npm (tested with Node 26.0.0, npm 11.12.1)
- [Bun](https://bun.sh) 1.4.2 or newer, for the test suite only
- [Claude Code](https://claude.com/claude-code) CLI (`claude` on your `PATH`)
- [Nexus](https://ultra-fast-buildathon.fireworks.ai) CLI (`nexus` on your `PATH`) with a Fireworks account
- Expo Go on the iOS simulator (Expo CLI installs it the first time)

## Setup from a fresh clone

1. Clone the repo and install dependencies. `npm install` also builds the Babel plugin and the Swipe server:

   ```sh
   git clone https://github.com/airowe/swipe.git
   cd swipe
   npm install
   ```

2. Connect Claude Code to Nexus. `nexus login` signs in to Fireworks once per machine; `nexus claude on` routes the `claude` CLI through Fireworks. Check it:

   ```sh
   nexus login
   nexus claude on
   nexus claude status
   ```

   `nexus claude status` should report `Connection: on`, `Provider: Fireworks` and `Model: auto`.

3. Start the Swipe server in one terminal. It listens on `127.0.0.1:4318` only and warms eight Nexus workers:

   ```sh
   npm run server
   ```

   Wait for `Nexus pool ready (8 workers)`. Warming takes roughly 5–13 seconds.

4. Start the example app in a second terminal. This opens the Swipe Shop in Expo Go on the iOS simulator:

   ```sh
   cd example
   npx expo start --ios
   ```

5. In the app:
   1. Add a product (tap `+`), set the quantity to 2 and type a gift note.
   2. Tap **Swipe** (bottom right), then tap the plain product card. It highlights and shows `ProductCard` and `src/components/ProductCard.tsx`.
   3. Type "plain and cramped, make me want to buy it" and press **Send**.
   4. Versions appear as they finish. Swipe left or right on the Swipe bar to move between them. Quantity and note stay put.
   5. Tap **Keep**. The file changes on disk, the diff appears in the app and in the server terminal, and the app still shows quantity 2 and the note. **Discard** restores the original and leaves the file untouched.

Run the checks at any time:

```sh
npm test          # Bun unit and integration tests
npm run typecheck # TypeScript across all workspaces
```

## How it works

Three parts in one npm-workspaces repo, plus the example app:

- **`packages/swipe/babel`** — a development-only Babel plugin. It wraps each exported component with `__swipeWrap` and records its id, file path, export name, imported modules and a normalised hook signature (computed at build time, because Hermes does not keep function source).
- **`packages/swipe/client`** — the in-app button, tap overlay, prompt panel, swipe bar and stable host component.
- **`packages/swipe/server`** — a local Node process that reads the source file, asks Nexus for four versions in parallel, validates and streams them, and writes the kept one.
- **`example/`** — the Swipe Shop demo app.

The flow:

1. **Tap to component.** `getInspectorDataForViewAtPoint` returns the tapped view. The client walks up React's internal fiber tree to the nearest Swipe host, which knows its file path, name and imports.
2. **Ask for four versions.** The server reads the file, builds four prompts (Bold and high-contrast, Warm and editorial, Playful and compact, Minimal and premium) and sends them to warm `claude` workers in parallel.
3. **Check each version.** Before a version is offered it must parse, compile, import only modules the original file already imports (plus `react` and `react-native`), export the same component name and keep the same hook signature. The app also test-renders each version offscreen and drops any that throw, without showing the red error screen.
4. **Stream and swap.** Versions are streamed over long-poll as they finish. The app evaluates the compiled code in memory and swaps it into a stable host component keyed by the hook signature, so React state survives when the hooks match. State is kept across all four versions in the demo.
5. **Keep or Discard.** Keep asks the server to write the chosen version's raw TSX to the original file, but only if the file is unchanged since the versions were made. The server returns `git diff` for the file, prints it, and the app shows it. Metro hot-reloads the file and the app keeps its state. Discard only restores the original in memory.

The example app also has a `Stage 1 checks` button that re-runs the tap-to-source check for five components. It is hidden by default; start Metro with `EXPO_PUBLIC_STAGE1_CHECKS=1 npx expo start --ios` to show it.

## Model settings

Swipe always runs `claude` with `--model auto` and no tools:

```
claude -p --model auto --tools "" --strict-mcp-config --no-session-persistence \
  --no-chrome --disable-slash-commands --input-format stream-json --output-format stream-json --verbose
```

Workers are persistent `stream-json` processes that are retired after each turn and replaced by warm spares. Model logging was added late, after stages 2–4, so this only covers requests logged since then: every redesign call in the 20-request benchmark (80 calls), the 5-request pool comparison (40 calls) and the later fresh-clone and demo runs was answered by `deepseek-v4p1-flash-1214-ultrafast`. Auto can choose other models too: in the fresh-clone check, two of the eight warmup calls were answered by `glm-5p3-flash`, while the four redesign calls were still `deepseek-v4p1-flash-1214-ultrafast`.

## Measured timings

All measurements are from the iPhone 18 Pro simulator (iOS 27.2) running the app in Expo Go, with the server on the same Mac. The server logs `[swipe] nexus <direction>: wait=<ms>ms response=<ms>ms model=<model>` for every Nexus call and `[swipe] worker warm: warmup=<ms>ms model=<model>` for every worker.

**20-request benchmark** (10 ProductCard, 10 Header; bursts of 3–6 requests, with 150 s idle between bursts). A script posted to `/redesign` and polled `/jobs/:id?since=n`; "first version" is the time from POST to the first version arriving, "all four" is until the job is done:

| | ProductCard (10 requests) | Header (10 requests) |
|---|---|---|
| First version | 1.8–4.1 s (median 2.8 s) | 2.0–4.5 s (median 2.9 s) |
| All four versions | 2.9–5.8 s | 2.7–5.8 s |
| Worker wait (per call) | 0–3.5 s (median 1.5 s) | 0–3.2 s (median 1.9 s) |
| Nexus response (per call) | 1.8–4.2 s (median 2.4 s) | 1.6–3.5 s (median 2.0 s) |
| Model | deepseek-v4p1-flash-1214-ultrafast | deepseek-v4p1-flash-1214-ultrafast |

The first request after an idle period waited 0–1 ms for a worker. Back-to-back requests waited up to 3.5 s because the previous job's workers were retired and replacements take about 3 s to warm.

**8 warm workers (4 serving + 4 spares), 5 back-to-back ProductCard requests**, compared with the same five requests on a 4-worker pool in the same session:

| | 4 workers | 8 workers |
|---|---|---|
| First version | 2.0–3.8 s | 2.2–3.1 s |
| All four | 4.0–8.7 s | 3.3–7.6 s |
| Worker wait, median (max) | 977 ms (3210 ms) | 0 ms (704 ms) |
| Nexus response, median (range) | 3130 ms (1813–7906 ms) | 3152 ms (2163–7354 ms) |

Warmup at server start was 3.3–3.7 s for 4 workers and 5.1–6.1 s for 8. Both pools saw one ~7–8 s Nexus response outlier, so the extra workers did not slow Nexus. Nexus latency varies: during one stage 4 session a warmup took about 39 s and the next two requests took 23–30 s to first version before recovering.

**In the app** (stage 3 and 4 runs, logged as `[swipe] first version ready in Nms` from pressing Send to the first version applied): 2.3–2.6 s on the ProductCard demo runs, 5.1 s for a "More like this" request, and 23–30 s during the slow Nexus window above. Keep → hot reload took effect on the next Metro bundle (about 28 ms of bundling) with quantity 2, the note and the total preserved.

## Known limits

- **Not tested on a real iPhone.** Everything was run in Expo Go on the iOS simulator. The server binds `127.0.0.1` only, so a physical phone cannot reach it without changing that.
- **Not tested on Android.** Android is out of scope.
- **Development mode only.** Production builds are not supported; the Babel plugin turns itself off in production.
- **Pinned stack.** Built against Expo SDK 58, React 19.3 and React Native 0.88.2. Tap-to-source and hiding the render error dialog rely on React Native internals and may break on other versions.
- **Function components only**, one component at a time, no class components.
- **Hooks must match.** A version keeps the original's hook signature. If they differ, the version is dropped (and state would reset if it were shown).
- **Keep needs an unchanged file and git.** Keep refuses with HTTP 409 if the file changed since the versions were made. Without git the file is still written, but the diff is empty.
- **Requires `claude` and `nexus` on your `PATH`** with Nexus connected; the server shells out to `claude` for every version. Scripts use POSIX `VAR=value` syntax, so Windows is untested.
- **Nexus latency is variable.** First versions are usually 2–4 s, but one session saw 23–30 s while Nexus itself was slow.
- **The example's Stage 1 checks** are hidden by default (`EXPO_PUBLIC_STAGE1_CHECKS=1` shows them) and cover tap-to-source only, not redesigns.

## Credits

### Third-party libraries

- [Expo](https://expo.dev) SDK 58 (`expo` ~58.1.4, `expo-status-bar` ~58.0.6, `babel-preset-expo` ~58.0.31) and [Expo Go](https://expo.dev/go)
- [React](https://react.dev) 19.3.0 and [React Native](https://reactnative.dev) 0.88.2
- [Babel](https://babeljs.io): `@babel/core`, `@babel/parser`, `@babel/types`, `@babel/preset-typescript`, `@babel/preset-react`, `@babel/plugin-transform-modules-commonjs`
- [TypeScript](https://www.typescriptlang.org) 6.0.3
- [Bun](https://bun.sh) 1.4.2 for tests
- [Claude Code](https://claude.com/claude-code) CLI, run through Nexus

### AI coding tools

Swipe was built in Claude Code through [Fireworks Nexus](https://ultra-fast-buildathon.fireworks.ai) Auto, which also answered the live redesign requests in the app. In every logged request (the 20-request benchmark, the 5-request pool comparison and later runs) Auto chose `deepseek-v4p1-flash-1214-ultrafast`. Requests from stages 2–4 ran before model logging was added, so they are not part of that claim.

### Dec 16–17 prototype

Before this repo, a throwaway prototype measured the risky parts on Dec 16–17, 2026 (recorded in [`SWIPE-PLAN.md`](SWIPE-PLAN.md)):

| Question | Result |
|---|---|
| Can a running app swap in new component code without a reload? | Yes. New code was usable 129–165 ms after saving. |
| Is switching smooth? | Yes. 100 switches, 16.7 ms median frame, 18.7 ms worst. |
| Does state survive? | Yes, when the hooks match. If they differ, only that component resets. |
| Can Nexus write four versions quickly? | First ready in 2.6–3.6 s. All four in 5.6, 6.7 and 10.0 s over three rounds. |
| Is the code good? | 12 of 12 compiled, kept state and passed behaviour tests. |

The prototype also found the lessons this build follows: render every version through one stable host component, compare hooks by normalised signature, put the swipe gesture on Swipe's own bar rather than on the component, test-render each version before offering it, and strip code fences from replies.
