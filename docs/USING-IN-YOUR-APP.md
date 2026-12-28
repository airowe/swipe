<p align="center"><img src="assets/swipe-icon-1024.png" width="96" height="96" alt="Swipe icon"></p>

# Using Swipe in your own Expo or React Native app

Swipe is a development tool. It runs next to your app on your Mac, edits your source files when you tap **Keep**, and is not meant to ship in a release build.

> **Releases.** `expo-swipe` 0.6.0 adds `init` and `doctor`. 0.5.1 is 0.5.0 (one-link remote hand-off, Metro through the tunnel, persistent pairing, multiple devices) plus two remote-mode security fixes; do not use 0.5.0 with `--remote`. See the [changelog](../CHANGELOG.md), [GitHub releases](https://github.com/airowe/swipe/releases) and [SECURITY.md](../SECURITY.md).

> **Status.** On 2026-12-21, `expo-swipe init` and `doctor` were verified with a tarball built from `expo-swipe` 0.6.2 in fresh Expo SDK 58 apps created with `create-expo-app`: `blank-typescript` (`App.tsx`) and the default Expo Router template. In both apps the `init` dry run printed diffs and changed nothing, `init --write` applied, a second `init --write` planned nothing, and `doctor` passed every applicable check. `tsc --noEmit` passed in the `blank-typescript` app both before and after `init`. The Expo Router template does not typecheck on its own, before or after `init`: today's template reports two CSS module declaration errors in its own files (`src/components/animated-icon.web.tsx` and `src/constants/theme.ts`), so its typecheck is not a check on Swipe. The simulator and Keep notes below are from earlier runs and were not re-run in this check.
>
> Verified on 2026-12-19 on the iPhone 18 Pro simulator (iOS 27.2), installing a packed `expo-swipe` 0.2.0 tarball with `npm install --save-dev` in two fresh apps outside this repository:
>
> - **Bare React Native 0.89.1** (new architecture, created with `npx @react-native-community/cli init`, no `expo` or `expo-ai` package installed): the Babel plugin with `module:@react-native/babel-preset`, `SwipeProvider` from `expo-swipe`, `npx expo-swipe`, selecting a component, a typed request, four versions, swiping the strip, and **Keep** writing `src/GreetingCard.tsx` on disk while Fast Refresh kept the app running; Style border Keep; resize; reorder; delete with undo; dock at the top, collapse to the bubble, expand, hide behind the tab and restore. `npm install --save-dev expo-swipe` did not install `expo` or `expo-ai`.
> - **Expo SDK 58** (`expo` 58.1.4, `react-native` 0.88.2, `react` 19.3.0) in Expo Go 58.0.9, with `npx expo install expo-ai` and `SwipeProvider` from `expo-swipe/expo`: the same core flow (four versions, swipe, **Keep** writing `src/GreetingCard.tsx` while the app hot-reloaded and kept running), and on-device request chips appeared in **Ask**, confirming the on-device runtime is still wired. `tsc --noEmit` resolves the package types.
>
> Design tokens: verified on 2026-12-19 in the example app and in a scratch app with a W3C `tokens.json`: generated versions used the theme/W3C token expressions with the token import, a Style token swatch edit wrote `theme.colors.surfaceAlt`, and with no token file versions used literals only.
>
> Also verified on 2026-12-19 in the example app on the same simulator: a public Figma frame link pasted in **Ask** attached the frame through Figma's REST API, four versions streamed and **Keep** wrote the frame's colours and font into `ProductCard.tsx`; an ordinary link still took the Chrome screenshot path; without `FIGMA_TOKEN` the one-line token message appeared. Not yet verified: a physical phone over LAN mode in either app type, branch links live, live Figma rate-limit responses, installing the 0.2.0 tarball from `npm pack` with `npm install` in a fresh app outside this repository, the optional props (`pickImage`, `voice`, `applyTheme`) in a bare React Native app, on-device transcript cleanup (the scratch apps had no `voice` prop), Android, and React on the web. Please open an issue if a step fails.

## Quick setup: init and doctor

Quick setup and the manual steps below are alternatives: use one or the other. If `init --write` succeeds, skip the manual Babel plugin and `SwipeProvider` steps (Expo steps 2 and 3, or bare React Native steps 2 and 3) and go straight to starting the server. Use the manual steps when you would rather edit the files yourself, or when `init` prints a `MANUAL` step for a shape it cannot edit safely.

Run these commands from your app folder (the folder that contains your `package.json`, the folder you pass to `--root`, and the `root` you pass to the Babel plugin):

```sh
npx expo-swipe init            # dry run: prints each planned change as a unified diff
npx expo-swipe init --write    # applies the edits, then runs the doctor checks
npx expo-swipe doctor          # read-only check: one line per check with the fix for failures
```

If Metro was already running, restart it with a clean cache after `init --write`: `npx expo start --clear`.

`init --write` refuses to overwrite an existing target file that is untracked or has uncommitted changes in git: it names the files, writes nothing and exits 1. Commit those files first, or pass `--force` to overwrite them anyway. New files it creates and files with no pending git changes are written normally.

`init` edits only files whose shape it can parse safely and preserves formatting outside the lines it changes. It creates `babel.config.js` when an Expo SDK 58 app has none, edits `babel.config.js`/`.cjs`, and wraps the root component (`src/app/_layout.tsx`, `app/_layout.tsx`, or `App.tsx`) in `<SwipeProvider>` behind `__DEV__`. In an existing config it rewrites an unresolvable `babel-preset-expo` preset to resolve through `expo` the same way a newly created config does, and it refuses to write a config whose presets or plugins cannot be resolved from the app folder (printing a manual step instead). It uses `expo-swipe/expo` only when `expo-ai` is installed; otherwise it uses the main `expo-swipe` entry so the bundle does not fail with `Unable to resolve module expo-ai`.

Mode flags add what those modes need: `--lan` adds the Metro `/swipe-token` route (creating `metro.config.js` in an Expo app that has none) and adds `.swipe-token` to `.gitignore`; `--remote` adds `expo.scheme` to `app.json`, adds `.swipe-token` to `.gitignore`, and prints the install commands for `expo-dev-client` and `cloudflared`; `--pr` prints the `gh` install or `gh auth login` command when needed. `--root <dir>` selects the app folder, and `--force` overwrites existing target files that are untracked or have uncommitted changes (without it, `init --write` refuses, names those files and exits 1).

`init` never installs packages, runs a package manager, edits native folders, stages or commits. A second run plans no changes. Shapes it cannot edit with confidence are left untouched and printed as manual steps instead: `.babelrc`/JSON Babel configs, `babel.config.mjs`/`.ts`, ESM `metro.config.js`, computed `app.config.js`/`.ts`, an already-mounted unguarded `SwipeProvider`, a component with several returns, and bare React Native URL schemes in `Info.plist`.

`doctor` checks the app folder and changes nothing. It prints `PASS`, `FAIL`, `N/A` (not applicable for the flags given), or `UNKNOWN` (could not tell, with the reason) per check, and for each failure the exact fix. Local checks: `expo-swipe` installed in `node_modules`, with its version compared against the version `package.json` expects (and against the running CLI when it is a different install); the Babel plugin, with every preset and plugin it names resolved from the app folder the way Babel resolves them; `SwipeProvider` mounted behind `__DEV__` with the right entry; the git repository; `claude` on `PATH` and signed in, as `claude auth status` reports it (with `--model apple`, `xcrun` instead; if it cannot tell, for example with a gateway or a key in your project's `.claude` settings, the check passes and says so); and, only with `--model auto`, the Nexus connection reported by `nexus claude status` (it reports only `Connection`, `Provider` and `Model`, never keys or tokens). It cannot tell whether your Nexus plan includes the model. With `--lan`: the Metro `/swipe-token` route and `.swipe-token` ignored by git. With `--remote`: the URL scheme, `expo-dev-client`, `cloudflared` on `PATH`, and Metro answering its `/status` route on the Metro port (default `8081`; a non-Metro process on the port is reported as something else listening). With `--pr`: `gh` installed and authenticated, and a git remote that can be reached. With `--mobbin`: a saved Mobbin login. `--json` prints the same results as JSON. Exit code is 0 when every applicable check passes and 1 otherwise.

The server also uses the same checks at startup: when a required piece for the chosen mode (`--lan`, `--remote`, `--pr`) is missing, it prints the same one-line fix before starting.

## Create a new app from scratch

If you do not have an app yet, `new` creates one with Swipe already set up. Run it from the folder that should contain the new app (not from inside another app):

```sh
npx expo-swipe new my-app --prompt "a habit tracker with today and stats screens"
```

What `new` scaffolds in `my-app`, a minimal Expo SDK 58 Expo Router app:

- `package.json` with `main: "expo-router/entry"`, the Expo SDK 58 packages the Expo Router template uses (`expo`, `expo-router`, `expo-status-bar`, `expo-linking`, `expo-constants`, `react`, `react-dom`, `react-native`, `react-native-safe-area-context`, `react-native-screens`, `react-native-web`; `react-dom` is pinned to the same version as `react`, because Expo Router's dependencies need it as a peer) and `expo-swipe` as a dev dependency
- `app.json` with the app name, slug and URL scheme, and no icon or splash images
- `babel.config.js` with `babel-preset-expo` and the Swipe Babel plugin (`root: __dirname`), the same config `init` creates
- `tsconfig.json` (strict), and a `.gitignore` that already ignores `.swipe-token`
- `app/_layout.tsx` rendering the router `Stack` inside `SwipeProvider` behind `__DEV__` (`const SwipeRoot = __DEV__ ? require('expo-swipe').SwipeProvider : Fragment;`), all wrapped in `SafeAreaProvider` from `react-native-safe-area-context`. The Stack hides its header (`headerShown: false`), so every screen draws its own title and, on routes other than `app/index.tsx`, its own back control
- `app/index.tsx`, a placeholder first screen, and `src/theme.ts`, a theme module with colors, spacing and radius

Then, in order:

1. `npm install` runs in the new folder (skip it with `--no-install`).
2. The scaffold is committed to a new git repository (`chore: scaffold my-app`). If the new folder is inside an existing git repository, nothing is committed and `new` tells you to commit the files yourself.
3. With `--prompt`, your description is sent to the model in a `claude` call (so `claude` must be on your `PATH` and set up as in [What you need](#what-you-need); each call can take a few minutes and gives up after five). The prompt includes your description, labelled as data, and the scaffold's `app/_layout.tsx` and `src/theme.ts`, and asks for the first screens, theme and components. The first screen you describe goes in `app/index.tsx`.
4. The reply is checked before anything is written. It may only create or change `app/index.tsx`, other `app/<route>.tsx` routes one level deep, and files under `src/`; `package.json`, `app.json`, `babel.config.js`, `tsconfig.json`, `.gitignore` and `app/_layout.tsx` cannot be changed. `app/index.tsx` is required, every route must default-export a component, imports must be `react`, `react-native`, packages in `package.json` other than the web-only `react-dom` and `react-native-web`, or relative paths to the generated files or the scaffold's `src/theme.ts`, and every file must parse and compile (at most 12 files and 256 KB). Files that pass are written together, with any earlier write undone if a later one fails, and committed (`feat: generate initial app`). If the reply fails a check, `new` prints the reason and asks once more, with the reason and the file paths it returned in the prompt.

Flags:

| Flag | What it does |
| --- | --- |
| `--prompt <text>` | Generate the first screens, theme and components after scaffolding. Without it you get the scaffold with its placeholder screen |
| `--model <name>` | Model used for `--prompt` (env `SWIPE_MODEL`; same default as the server, see [Choose a model](#choose-a-model)). `apple` is refused, because its context is too small |
| `--no-install` | Skip `npm install`; it is added to the printed next steps. Generation still works, because the checks read `package.json`, not `node_modules` |
| `--dry-run` | Print the files and the commands `new` would write and run (including the model call when `--prompt` is given); writes nothing, runs nothing and does not call the model (with `--prompt` it still checks that `claude` is on your `PATH`) |
| `--force` | Write the scaffold files into a folder that is not empty; other files in it are kept and only the scaffold files (and `package-lock.json`) are committed. Without it, `new` refuses a non-empty folder |

When it finishes, `new` prints the files it wrote, what it ran (install ran or was skipped, git committed or why not) and the next steps:

```sh
cd my-app
npx expo start --ios
npx expo-swipe        # in a second terminal, from my-app
```

`new` does not start Metro or a simulator. The app name is the folder name and must start with a letter.

When something fails, `new` exits 1 and says what to do next:

- **The folder is not empty:** nothing is written. Choose a new folder, or pass `--force`.
- **`npm install` fails:** the scaffold stays in place, the prompt is not sent, and `new` prints the command to retry (`cd <folder> && npm install`).
- **The generated reply fails a check twice:** `new` asks once more after the first failure. If the second reply fails too, nothing from either is written, the message names the file and the last reason, and the scaffold stays in place and runnable. A failed or timed-out `claude` call is not retried. To try again, run `new` with `--prompt` in a new folder.

The new app needs no `init` and no manual Babel or `SwipeProvider` steps: Swipe is already wired, so the in-app flows work as soon as the server and the app are running, including **Add component** and, because the scaffold is an Expo Router app, **New screen**. With `--prompt`, the generated app always includes at least one component file under `src/components/` so there is something to select.

## What you need

Required:

- macOS with Xcode and an iOS simulator, and an iOS app that runs on it:
  - an Expo app on SDK 58 (React 19, React Native 0.80 or newer) running in Expo Go or a development build on the simulator, or
  - a bare React Native app (tested with React Native 0.89.1, new architecture) built with Xcode
- Node.js 22 or newer and npm
- git, with your app in a git repository, so every kept change is a reviewable diff (`init --write` also checks the git status of the files it edits)
- [Claude Code](https://code.claude.com/docs/en/setup) CLI (`claude` on your `PATH`): install with `curl -fsSL https://claude.ai/install.sh | bash` (see https://code.claude.com/docs/en/setup), then run `claude` once to sign in. An API key or a local model works too: see [Choose a model](#choose-a-model)

Needed only for the features that use them:

- Google Chrome at `/Applications/Google Chrome.app` (or `SWIPE_CHROME_PATH`) for link screenshots
- `whisper-cli` (whisper.cpp, e.g. `brew install whisper-cpp`) and a Whisper model in `~/.cache/hyperframes/whisper/models` (`ggml-small.en.bin`, or `ggml-medium.en.bin` as fallback) for voice input
- [GitHub CLI](https://cli.github.com) (`gh` on your `PATH`) signed in, for pull request mode (`--pr`)
- `cloudflared` (`brew install cloudflared`) for remote mode (`--remote`)
- `FIGMA_TOKEN` (or `--figma-token-file`) for Figma frame links
- A [Mobbin](https://mobbin.com) account on a Pro, Team or Enterprise plan for [Mobbin inspiration](#mobbin-inspiration-optional) (no extra package to install; connect with `npx expo-swipe mobbin login`)
- Network access from the Mac to `raw.githubusercontent.com` to [start from an Open UI snippet](#start-from-an-open-ui-snippet) or [use one in Ask](#open-ui-in-ask) (no account or token)
- Network access from the Mac to `raw.githubusercontent.com` to [start from a React Native Reusables component](#start-from-a-react-native-reusables-component) (no account or token)
- Network access from the Mac to `luceui.dev` to [start from a Luce component](#start-from-a-luce-component) (no account or token)
- An iPhone on the same Wi-Fi as the Mac with Expo Go for SDK 58, for LAN mode on a real phone (see [Requirements](REFERENCE.md#requirements))

## Expo apps

These manual steps are an alternative to Quick setup above: use one or the other. Run every command from your app folder (the folder that contains your `package.json`).

### 1. Install the package

```sh
npm install --save-dev expo-swipe
npx expo install expo-ai
```

`expo-swipe` has no Expo dependency in its main entry. `expo` and `expo-ai` are optional peer dependencies; install `expo-ai` if you want the on-device request chips and transcript cleanup (Apple Intelligence devices on iOS 26 or later; in Expo Go 58.0.9 the native module is included). If you skip `expo-ai`, import `SwipeProvider` from `expo-swipe` rather than `expo-swipe/expo` (the `expo-swipe/expo` entry requires `expo-ai` to resolve; `init` chooses the right entry for you). On devices without the model, or when using the main entry, Swipe works the same way on the Mac with no chips and the transcript left unchanged.

Metro needs no extra configuration: `expo-swipe` ships compiled JavaScript and type declarations, and it uses your app's single copy of React through peer dependencies.

<details>
<summary>From source (contributors)</summary>

```sh
git clone https://github.com/airowe/swipe.git
cd swipe
npm install
cd packages/swipe
npm pack --pack-destination /path/to/your-app
cd /path/to/your-app
npm install --save-dev ./expo-swipe-<version>.tgz
npx expo install expo-ai
```

Replace `<version>` with the version `npm pack` printed (for example `expo-swipe-0.8.0.tgz`). `npm pack` runs the package's `prepack` build. Delete the tarball after installing.

</details>

### 2. Add the Babel plugin

In `babel.config.js`:

```js
const path = require('path');
const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [path.dirname(require.resolve('expo/package.json'))],
});

module.exports = function (api) {
  api.cache(true);
  return {
    presets: [expoPreset],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
```

Resolving `babel-preset-expo` through `expo` matters in a fresh Expo app, where `babel-preset-expo` is nested under `node_modules/expo/node_modules` and is not directly resolvable from your `babel.config.js` (Babel would fail with `Cannot find module 'babel-preset-expo'`). It also works when the preset is hoisted or listed in your `package.json`.

The plugin wraps each exported component in your project so Swipe can map a tap back to its source file. It leaves exported hooks and other functions alone, and skips Expo Router `+api`, `+middleware` and `+html` files, `node_modules` (including `expo-swipe`'s own compiled files) and anything outside `root`. Restart Metro with a clean cache after adding it:

```sh
npx expo start --clear
```

### 3. Wrap your app

Put `SwipeProvider` around the root of your app (`App.tsx`, or the root `_layout.tsx` in an Expo Router app). Loading it with `require` behind `__DEV__` keeps Swipe out of production bundles:

```tsx
import { Fragment } from 'react';

const SwipeRoot = __DEV__ ? require('expo-swipe/expo').SwipeProvider : Fragment;

export default function App() {
  return (
    <SwipeRoot>
      <YourApp />
    </SwipeRoot>
  );
}
```

`expo-swipe/expo` wires the on-device runtime (`expo` and `expo-ai`) into `SwipeProvider`; install `expo-ai` first (`npx expo install expo-ai`). If `expo-ai` is not installed, use `expo-swipe` instead. The main entry `expo-swipe` never references Expo, so a bare React Native app can import it without installing Expo packages.

**Upgrading from 0.1.x:** the main entry no longer loads `expo` or `expo-ai`. To keep on-device suggestions and transcript cleanup, change the import from `'expo-swipe'` to `'expo-swipe/expo'` (and keep `expo-ai` installed). If you don't need on-device features, you can stay on `'expo-swipe'` and drop `expo-ai`.

That is enough for tap-to-select, typed requests, four live versions, and Keep.

### Optional props

| Prop | What it enables | Starting point |
| --- | --- | --- |
| `pickImage` | Photo and camera references in Ask, and the **Photo** reference in Add component and New screen | Copy [`example/src/attachImage.ts`](../example/src/attachImage.ts); needs `expo-image-picker` and `expo-image-manipulator` |
| `voice` | Spoken requests | Copy [`example/src/voiceRecorder.ts`](../example/src/voiceRecorder.ts); needs `expo-audio` and `expo-file-system`, plus `whisper-cli` on the Mac |
| `applyTheme` | Live preview of app-wide themes | See [`example/src/themeRuntime.ts`](../example/src/themeRuntime.ts): a function that receives the candidate theme module's exports (or `null` to reset) and makes your app re-render with them |
| `onDevice` | Set to `false` to turn off on-device request suggestions and transcript cleanup | Defaults to `true` |
| `serverUrl` | Point at a Swipe server on a non-default address | Defaults to port `4318` on the Mac that serves your Metro bundle |

Install the Expo packages with `npx expo install <package>` so the versions match your SDK.

Without the optional props, Swipe still selects components, sends typed requests, takes link screenshots, edits styles, and keeps changes. The composer's input icons stay visible: without `voice` the microphone shows `Voice unavailable`, and without `pickImage` the photo and camera icons do nothing. **Link** needs no prop (only Google Chrome on the Mac). **Theme** (in the pill's **Scope → Whole app**) without `applyTheme` still asks Nexus and shows four themes in the strip, but your app does not change and no error appears, so pass `applyTheme` if you want to preview themes.

### 4. Start the Swipe server for your app

From your app's folder:

```sh
npx expo-swipe
```

Wait for the line ending in `ready (8 workers)`, then start your app as usual (`npx expo start`; add `--clear` the first time after adding the Babel plugin). Tap the round Swipe button (label `Turn on Swipe`), tap a component, and the Swipe pill appears at the bottom of the screen (above your tab bar or bottom safe area). Tap **Ask** to open the composer and describe the change. Versions arrive above a fixed-height strip with **Keep** and **Discard**; **Keep** writes the file on disk and the app hot-reloads while keeping its state.

`expo-swipe` serves the current directory by default, so run it from the folder you passed as `root` to the Babel plugin. If `claude` is not on your `PATH`, it exits with a one-line message saying how to install Claude Code.

### Choose a model

The server prints the model it uses when it starts. With no `--model`, it uses Haiku through Claude Code, even when Fireworks Nexus is connected.

| Option | Start Swipe with | Cost |
| --- | --- | --- |
| Your Claude Code login | `npx expo-swipe` | Counts towards your Claude plan |
| Your Anthropic API key | `ANTHROPIC_API_KEY` set in the terminal, then `npx expo-swipe` | About $0.01 per redesign with `haiku`, about $0.20 with `sonnet` |
| Another provider with an Anthropic-compatible API, such as [OpenRouter](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) | `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` set as that provider describes, then `npx expo-swipe --model <its model name>` | That provider's price |
| A local model through [Ollama](https://docs.ollama.com/api/anthropic-compatibility) | `ANTHROPIC_BASE_URL=http://localhost:11434 ANTHROPIC_AUTH_TOKEN=ollama npx expo-swipe --model <model> --pool-size 1` | Free |
| Fireworks Nexus | `nexus login`, `nexus claude on`, then `npx expo-swipe --model auto` | Your Nexus plan |
| Apple's on-device model (experimental) | `npx expo-swipe --model apple` | Free |

- Swipe never reads, stores or logs your key. The `claude` command picks it up from the environment.
- Settings in `~/.claude/settings.json` win over the terminal's environment. Nexus writes its connection there, so while it is on, every request goes through its gateway, including those for Claude models. Run `nexus claude off` to send them straight to Anthropic or to use your own key.
- The cost figures come from one 75-line component on 23 December 2026. They cover a plan, four versions and the workers warmed to replace the ones used. Each worker also makes one short call when the server starts; lower `--pool-size` to make fewer.
- OpenRouter and Ollama are untested with real models. The key, address and model name were checked against a stand-in server.

**Apple's on-device model** needs an Apple silicon Mac with Apple Intelligence on, macOS 26 or later and Xcode 26 or later. Nothing leaves the Mac, and no key or `claude` is needed. The first start compiles a small helper into `~/Library/Caches/expo-swipe`. Expect less from it:

- It is slow. On an M1 Pro, a 75-line component took 18 seconds for the first version and 71 seconds for all four; Haiku took 4.5 and 4.9 seconds.
- Most versions change colours and spacing and leave the layout alone. Swipe dropped two of those four because they used design tokens that do not exist.
- It only fits small components. The model reads and writes 4,096 tokens in total, and the server terminal says when a component is too long.
- It cannot read images or generate an app with `new --prompt`.

### Flags

A flag wins over its environment variable:

| Flag | Environment variable | Default | What it does |
| --- | --- | --- | --- |
| `--root <dir>` | `SWIPE_ROOT` | current directory | App folder to edit; must match the Babel plugin's `root` |
| `--port <n>` | `SWIPE_PORT` | `4318` | Port to listen on |
| `--lan` | `SWIPE_LAN=1` | off | Listen on all network interfaces for a phone on the same Wi-Fi |
| `--token-file <path>` | `SWIPE_TOKEN_FILE` | `.swipe-token` | Where to write the LAN token |
| `--model <name>` | `SWIPE_MODEL` | `haiku` | Model that writes the versions; see [Choose a model](#choose-a-model) |
| `--pool-size <n>` | `SWIPE_POOL_SIZE` | `8` | Number of warm model workers |
| `--ask-timeout <s>` | `SWIPE_ASK_TIMEOUT` | `90` | Seconds a request to `claude` (Nexus or a Claude Code model) may take before it is dropped (10–600); `--model apple` keeps its own 120 s limit. With `--remote`, keep it under 100: Cloudflare ends a tunnelled request that waits longer, and a Keep that needs the model waits for its reply |
| `--pr` | `SWIPE_PR=1` | off | Record every Keep on a session branch and one pull request (needs git, a remote and signed-in `gh`) |
| `--remote` | `SWIPE_REMOTE=1` | off | Expose the server and Metro through `cloudflared` quick tunnels with QR/link pairing; always requires a token |
| `--pair-scheme <name>` | `SWIPE_PAIR_SCHEME` | `expo.scheme` in `app.json` | App URL scheme used in the pairing link |
| `--metro-port <n>` | `SWIPE_METRO_PORT` | `8081` | Local Metro port to tunnel in remote mode |
| `--device-label <name>` | `SWIPE_DEVICE_LABEL` | `device-1` | Label for the first device that pairs in remote mode; later ones get `-2`, `-3` |
| `--tokens <path>` | `SWIPE_TOKENS` | found automatically | Design tokens file to use; see [Design tokens](#design-tokens) |
| `--figma-token-file <path>` | `FIGMA_TOKEN` (the token itself) | none | File to read the Figma access token from; see [Figma links](#figma-links) |
| `--mobbin` | `SWIPE_MOBBIN=1` | off | Turn on Mobbin inspiration search (needs `npx expo-swipe mobbin login` first; see [Mobbin inspiration](#mobbin-inspiration-optional)) |
| `--help` | | | Show usage |
| `--version` | | | Show the version |

If you change the port, pass the same address to `SwipeProvider` with the `serverUrl` prop.

Subcommands, recognised only as the first argument:

```sh
npx expo-swipe doctor [--root <dir>] [--lan] [--remote] [--pr] [--mobbin] [--metro-port <n>] [--model <name>] [--json]
npx expo-swipe init [--root <dir>] [--lan] [--remote] [--pr] [--metro-port <n>] [--write] [--force]
npx expo-swipe mobbin login|status|logout [--json]
npx expo-swipe new <dir> [--prompt <text>] [--model <name>] [--no-install] [--dry-run] [--force]
```

`new` creates a new app instead of editing one; see [Create a new app from scratch](#create-a-new-app-from-scratch).

### 5. On a real phone (optional)

By default the server only listens on `127.0.0.1`. The server does not need a token in this mode, but it answers `403` to requests from web pages, unless the page itself is served from `localhost`. To use a phone on the same Wi-Fi, start it in LAN mode from your app's folder:

```sh
npx expo-swipe --lan
```

LAN mode requires a token on every request. The token is written to `.swipe-token` in the folder you ran the command from; use `--token-file <path>` (or `SWIPE_TOKEN_FILE`) if you want it elsewhere. The app fetches the token from Metro, so add this route to your `metro.config.js`:

```js
const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const tokenFile = path.resolve(__dirname, '.swipe-token');

const enhance = config.server?.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const base = enhance ? enhance(middleware, server) : middleware;
  return (req, res, next) => {
    const url = (req.url || '').split('?')[0];
    if (req.method === 'GET' && url === '/swipe-token') {
      try {
        res.setHeader('content-type', 'text/plain');
        res.end(fs.readFileSync(tokenFile, 'utf8').trim());
      } catch {
        res.statusCode = 404;
        res.end('');
      }
      return;
    }
    base(req, res, next);
  };
};

module.exports = config;
```

Add `.swipe-token` to your `.gitignore`. Any device on the network can read the token from Metro, so use LAN mode only on a Wi-Fi network you trust.

### Remote hand-off (optional)

For a development build away from your Wi-Fi, run Metro (`npx expo start --dev-client`) and start the server with `--remote --pr` (or `SWIPE_REMOTE=1`). Swipe starts a Cloudflare quick tunnel for the Swipe server and another for a credential-protected proxy in front of Metro, and prints one hand-off link and QR code that opens your development build at the tunnelled bundle and pairs it in the same step. Pairing is stored on the device (via `expo-file-system` when installed, otherwise in memory with one warning line) for 24 hours, several devices can pair in one session (`p` for a new link, `1`–`9` or `r` to revoke), and `--pr` records which device a keep came from. The Metro credential is in the URL path and is visible to Cloudflare's edge; see [HANDOFF.md](HANDOFF.md#from-anywhere-remote-mode) and [SECURITY.md](../SECURITY.md). Expo Go cannot open the one-link launch URL; use a development build.

## React Native without Expo

A bare React Native app (created with `npx @react-native-community/cli init`, no `expo` package) works with the same package and server. No native module and no `metro.config.js` change is needed for the simulator.

These manual steps are an alternative to Quick setup above: use one or the other. Run every command from your app folder (the folder that contains your `package.json`).

### 1. Install the package

```sh
npm install --save-dev expo-swipe
```

Do not install `expo` or `expo-ai`; both are optional peers, and `npm install` leaves them out. There is no `npx expo install` step in a bare app.

### 2. Add the Babel plugin

In `babel.config.js`, keep the React Native preset and add the Swipe plugin:

```js
const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['module:@react-native/babel-preset'],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
```

Restart Metro with a clean cache after adding it:

```sh
npx react-native start --reset-cache
```

### 3. Wrap your app

Load `SwipeProvider` from the main entry, not `expo-swipe/expo`:

```tsx
import { Fragment } from 'react';

const SwipeRoot = __DEV__ ? require('expo-swipe').SwipeProvider : Fragment;

export default function App() {
  return (
    <SwipeRoot>
      <YourApp />
    </SwipeRoot>
  );
}
```

The main entry has no `expo` or `expo-ai` references, so Metro bundles it without those packages. Using `expo-swipe/expo` in a bare app fails to bundle with `Unable to resolve module expo`; that entry is only for Expo apps.

### 4. Start the server and the app

Start the server from your app's folder, exactly as for an Expo app:

```sh
npx expo-swipe
```

Wait for the line ending in `ready (8 workers)`. Build and run the app on the simulator as usual (the first native build takes a few minutes):

```sh
npx react-native run-ios
```

Start Metro separately if it is not already running (`npm start`). Fast Refresh and **Keep** work the same way: **Keep** writes the file and Metro reloads it while the app keeps its state.

### What is different without Expo

- **On-device features are off.** Request chips and transcript cleanup need `expo` and `expo-ai`, which only the `expo-swipe/expo` entry loads. In a bare app the composer shows no chips and voice transcripts stay as written; nothing errors.
- **Optional props need your own implementations or Expo modules.** `applyTheme` works without Expo (it is a plain callback). `pickImage` and `voice` need image/audio libraries — the copies in `example/src` use `expo-image-picker`, `expo-image-manipulator`, `expo-audio` and `expo-file-system`. Without them, the microphone shows `Voice unavailable` and the photo and camera icons do nothing.
- **No Expo Go.** The app is a normal native build, so run it with `npx react-native run-ios` (or Xcode). The CLI flags, LAN mode and token route are the same; LAN mode still needs the `/swipe-token` route in your `metro.config.js` (see the Expo phone section).
- **Keep writes the component file in place**, as in an Expo app, and the Babel plugin skips `node_modules` including `expo-swipe`.

## Pull request mode (hand-off)

Start the server with `--lan --pr` (or `SWIPE_PR=1`) when handing a build to a designer. Every Keep still writes into your working folder and is also committed — only the files Swipe wrote, one commit per keep — to a session branch `swipe/<date>-<short id>`, pushed, and collected in one pull request against the branch you had checked out. Your branch, index and unrelated uncommitted edits are left untouched; if a file already had uncommitted edits, the commit is skipped and reported. At start Swipe checks the git repository, remote, branch and `gh` sign-in and prints either `[swipe] pull request mode on: …` or `[swipe] pull request mode is off: <reason>`. The Kept card shows `Added to pull request #12` or one plain failure sentence. See [HANDOFF.md](HANDOFF.md) for the full hand-off guide, including making a development build for the designer's iPhone and the limits (the Mac must be running Metro and the server; TestFlight and store builds cannot work).

### From anywhere (remote mode)

If the designer's phone is not on your Wi-Fi, run Metro (`npx expo start --dev-client`) and add `--remote` to the server (`npx expo-swipe --remote --pr`). Swipe keeps its server on `127.0.0.1`, connects to Metro there, starts one Cloudflare quick tunnel for each with `cloudflared` (`brew install cloudflared`; no account or sign-in), and prints a plain warning and one hand-off link with a QR code. Opening the link loads your development build from the tunnelled Metro and pairs it: the app exchanges a single-use 10-minute code for its own credential over HTTPS (the token is never in a URL) and shows `Paired with Swipe at <host>`. If Metro is not running or its tunnel cannot start, Swipe prints a pairing link for the Swipe server only. `--remote` always requires the token, applies the hardening in [SECURITY.md](../SECURITY.md) (constant-time token check, per-address lockout, realpath path checks, body and text caps), and works together with `--pr`. Stopping the server stops both tunnels. See [HANDOFF.md](HANDOFF.md#from-anywhere-remote-mode). Only `GET /healthz` (returns `{"ok":true}`) and `POST /pair/exchange` are reachable without the token.

## Design tokens

Swipe uses the app's design tokens when it can find them, without configuration. With no tokens found, everything behaves exactly as before.

1. **Discovery order:** `--tokens <path>` on `npx expo-swipe` (or `SWIPE_TOKENS`), then a W3C Design Tokens file (`*.tokens.json` or `tokens.json`, following [Design Tokens Format Module 2025.10](https://www.designtokens.org/TR/2025.10/format/)), then a theme module in a conventional place (`theme.ts|js`, `tokens.ts|js`, `colors.ts`, `colours.ts`, `palette.ts`, `constants/theme.ts`, `constants/Colors.ts` and similar). Theme modules are parsed with the Babel parser, never executed.
2. **What is read:** named colours, spacing, radii, font families/sizes/weights and shadows, with their value, the expression a component writes (for example `theme.colors.accent`, `Spacing.three`, `tokens.color.brand.$value.hex`) and the import it needs. Light/dark variants are kept as pairs; the model is capped at 120 tokens. Computed values, imports, spreads and unresolved aliases are skipped and counted. In a W3C file, a value the JSON does not hold in a form a style accepts (a `rem` dimension, a transparent or hex-less color object, a shadow object) is skipped too. The server logs `[swipe] tokens: source=… tokens=… skipped=…`.
3. **Generated versions:** plan and version prompts get the token list as data inside `<<<DESIGN_TOKENS … DESIGN_TOKENS>>>` with the rule to use a token when a value matches or is close and a literal otherwise. The detected token module is the only import added to the allowed-imports check; a version that references an unknown token is rejected.
4. **Style edits:** the colour strip shows the app's colours first as named swatches, then the existing swatches and the wheel. Picking a named token writes its expression and adds the import; the wheel writes a literal. The radius slider snaps within 1 px of a radius token and writes the expression (padding/gap spacing tokens snap the same way in the change builder). Editing a value that is already a token expression rewrites the whole expression safely.
5. **Kept card:** after Keep, the card shows how many values came from the theme, for example `9 of 16 values from your theme`.

Verified on 2026-12-19 on the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9): in the example app a generated ProductCard used `theme.spacing.lg`, `theme.radius.card` and `theme.colors.*` with `import { theme } from '../theme'`, and Style → fill → a named token swatch wrote `theme.colors.surfaceAlt`; in a scratch app with only a W3C `tokens.json` a kept version used `tokens.color.*`, `tokens.spacing.*` and `tokens.radius.*` with `import tokens from '../tokens.json'`; with the token file removed, versions used literals and the kept card showed no token line. Figma links and tokens together: the frame's white mapped to `theme.colors.surface`, non-token values stayed literals. Not verified: a bare React Native app with tokens, a physical phone, dark-variant token picking, `--tokens` live on the simulator (unit-tested).

## Figma links

In the Ask composer, tap the link icon and paste a link to a Figma frame (right-click the frame in Figma and choose **Copy link to selection**). Swipe uses that frame as the reference image, exactly as it does for a photo, and also sends the model a short summary of the frame's exact values: hex colours, corner radii, shadows, font family/size/weight, padding and gaps. The existing shape rule still applies: if the frame's shape differs from the component, Swipe asks what to take from it. Nothing new appears in the menu.

1. **Create a token.** In Figma, open the account menu → **Settings** → **Security** → **Personal access tokens** → **Generate new token**. Give it the **`file_content:read`** scope (read-only; this is the only scope the two calls need) and copy the token. See [Figma's personal access token instructions](https://developers.figma.com/docs/rest-api/personal-access-tokens/).
2. **Give it to the server.** Either set `FIGMA_TOKEN` in the environment of the process running `npx expo-swipe`, or save the token in a file and run:

   ```sh
   npx expo-swipe --figma-token-file /path/to/figma-token
   ```

   The flag wins over `FIGMA_TOKEN`. The token is read only by the server: it is never sent to the app, never written to disk, never logged and never included in a model prompt.
3. **Paste the frame link.** In **Ask**, tap the link icon, paste the link and send it. With a token, Swipe fetches the rendered PNG and the node values from `api.figma.com` and attaches the image; without a token it shows one line: `Figma links need a Figma access token on the computer running Swipe. Set FIGMA_TOKEN (or pass --figma-token-file <path> to npx expo-swipe).` and does not screenshot the sign-in wall.

Supported links: `/design/`, legacy `/file/`, `/proto/`, `/board/`, `/slides/`, `/deck/`, embed links, and branch links (`/design/<file>/branch/<branch>/…`), all with a `node-id` query parameter (`12-345` in the URL becomes `12:345` for the API; `%3A` also works). A file link with no `node-id` is rejected with a message asking for a link to a specific frame. Ordinary non-Figma links still go through Chrome screenshots.

Figma's image and node endpoints are Tier 1: 20 calls per month for View/Collab seats and Starter plans, and 10–20 per minute for Dev/Full seats on Professional, Organization and Enterprise plans. Swipe makes two calls per Figma link. Rate limits come back as a plain message with Figma's retry time.

Verified on 2026-12-19 on the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9) in the example app with a public community file frame (`DataTalks.Club-event-banners`, node `3389:164`): pasted the frame link, saw the shape prompt, picked **Everything**, answered the plan's clarifying question, got four versions, swiped the strip and tapped **Keep**, which wrote the frame's colours (`#032911`, `#F4F0ED`) and Ubuntu font into `ProductCard.tsx`; an ordinary `https://example.com` link still took the screenshot path; without `FIGMA_TOKEN` the one-line message appeared with no screenshot. Figma calls took 6.3 s (image) + 1.2 s (nodes) cold and 1.5 s + 0.4 s warm. Not verified: a physical phone, branch links live, and live rate-limit responses (unit-tested with fixtures).

## Mobbin inspiration (optional)

[Mobbin](https://mobbin.com) is a library of screens from real apps. With Mobbin inspiration on, you can search it from the Ask composer and attach one screen as the reference image, to borrow a layout, hierarchy or interaction pattern for the selected component. It is off by default and needs a Mobbin account on a Pro, Team or Enterprise plan. There is no extra package to install in your app or on the Mac.

1. **Connect your Mobbin account** on the Mac that runs the server:

   ```sh
   npx expo-swipe mobbin login
   ```

   This prints `Opening Mobbin login in your browser. If it does not open, visit: <url>`, opens Mobbin's sign-in page in your browser, then waits for the browser to return to a one-time callback on `127.0.0.1` (press Ctrl+C to cancel; it gives up after 5 minutes). The URL holds no secret, only the client id, a one-time state value and the PKCE challenge. The login is saved to `~/.swipe/mobbin.json` with file mode 0600; set `SWIPE_MOBBIN_TOKEN_FILE` to keep it elsewhere. It belongs to your user, not the app, so one login serves every app on the Mac, and `--root` is ignored. The login stays on the Mac: it is never sent to the app or included in a model prompt.

   `npx expo-swipe mobbin status` prints `Mobbin: connected` or how to connect, with exit code 0 when connected and 1 when not (`--json` prints `{"connected":true}` or `{"connected":false}`). `npx expo-swipe mobbin logout` deletes the saved login from the Mac. To revoke Swipe's access on Mobbin's side as well, use `https://mobbin.com/settings/mcp`.
2. **Start the server with Mobbin on:**

   ```sh
   npx expo-swipe --mobbin
   ```

   or set `SWIPE_MOBBIN=1`. It combines with `--lan`, `--remote` and `--pr`. `npx expo-swipe doctor --mobbin` checks that a Mobbin login is saved (it does not contact Mobbin), and the server prints the same one-line fix at startup when it is not. `init` has no `--mobbin` option: nothing in your app changes.
3. **Search and pick one screen.** In **Ask**, tap the sparkles icon (**Inspiration**, label `Mobbin inspiration`). It appears only when the server was started with `--mobbin`. Choose **iOS** or **Web**, type what you are looking for (for example `checkout summary`) and search; screens come back as thumbnails with the app name. Tap one and the Swipe server downloads the full-size screen from Mobbin and attaches it as the reference image, labelled `Inspiration: <App> (Mobbin)`. Then type your request and send it as usual. A Mobbin screen is always a reference: it cannot be switched to **Add to component**. [Add a component](#add-a-component) and [New screen](#new-screen-expo-router) have the same **Inspiration** button among their [reference inputs](#attach-a-reference-image-optional).

The plan and version prompts name the app and its Mobbin link as data and tell the model to use the screen only for layout, hierarchy and interaction patterns, and not to copy its branding, copy, logos or exact visuals.

**Routes.** The app calls `POST /mobbin/search` and `POST /mobbin/image` on the Swipe server. Both sit behind the same token check as every other route in `--lan` and `--remote`, and answer `503` when the server was started without `--mobbin`.

**Limits.**

- Swipe uses Mobbin's Standard Search only (0 AI credits per search) and never uses Deep Search.
- Mobbin allows 60 requests per 60 seconds per user. When Mobbin answers `429`, the app shows `Mobbin rate limit reached. Try again later.` and the server passes on Mobbin's `Retry-After` header (60 seconds when Mobbin sends none).
- Each request to Mobbin (search, login steps and refreshing the saved login) gives up after 30 seconds, and the next search starts fresh.
- Mobbin's high-resolution image URLs expire after 30 days.
- A search result can be picked for 10 minutes after the search, and only from the same server run; after that, search again.

**Privacy.** Your search text and the chosen platform go to Mobbin. Mobbin sends queries to its AI query-interpretation providers (Vercel AI Gateway, Google Cloud and OpenAI); see [Mobbin's privacy and data page](https://docs.mobbin.com/mcp/privacy-and-data) before searching for anything you would not share. The screen you pick, with its app name and Mobbin link, then goes to the model with your request, like any other reference image.

Not yet verified on a simulator or phone with a live Mobbin account. The steps above describe the implementation; the login, search, image download, routes and error messages are covered by unit and route tests with stubbed Mobbin responses. Please open an issue if a step fails.

## Open UI in Ask

The Ask input row has an **Open UI** icon that searches the same [Open UI](https://github.com/21ar/open-ui) snippets as [Add component](#start-from-an-open-ui-snippet). Use it to redesign the selected component after an interaction pattern from a real app. It is always on: no flag, account or token.

1. Select a component and tap **Ask**.
2. Tap the **Open UI** icon at the end of the input row. Search titles, apps, categories and tags, or leave the box empty to browse the first 24 snippets.
3. Tap a result. The search closes and a chip reads `Open UI: <title> — <app>`. Type your request and send it as usual. The chip stays for follow-up requests until you tap **×** on it; after that, requests go without it.

**What goes to the model.** The app sends only `openUi: { id }` with `POST /redesign`. The server looks the snippet up as for Add component. The plan prompt gets an attribution line (title, app and link) and the snippet's short description; the version prompts also get its guide (up to 12,000 characters) and Swift source (up to 24,000 characters), all marked as data. A rule tells the model to apply the pattern's layout, hierarchy, interaction and motion to the existing component as inspiration, keep the component's own content, data and behavior, and not copy the pattern's branding, copy, logos, exact visuals or Swift names. Every Ask rule still applies: the same hooks in the same order, the same exports and props, and only the allowed imports.

**Images.** The snippet's largest image is attached only when your request has no image of its own. A photo, link screenshot or Mobbin screen you attached is sent instead, and the prompt then leaves out the line describing the snippet's image. The snippet's image is never added to your app with **Add to component**.

**Errors.** If the snippet is no longer in the catalog, the request answers `400` `unknown Open UI snippet`; pick another. When GitHub cannot be reached the request answers `502`, and when the lookup takes more than 30 seconds it answers `504`. No versions are started in either case. Network, cache, licensing and privacy are as described in [Start from an Open UI snippet](#start-from-an-open-ui-snippet).

Covered by unit and route tests with stubbed GitHub and model responses; not yet run on a simulator or phone. If a step fails for you, open an issue.

## Add a component

With a component selected, Swipe can generate a new component and place it inside the selected one.

1. Select the component, open **Scope** in the pill and tap **Add component**.
2. Describe the new component, and set its name in the small name line under the description (prefilled `NewComponent`; a capitalized name with letters and digits, like `PromoBanner`). Open **Options** to see the file it will write, shown as the **File** field placeholder: `src/components/<Name>.tsx` when the selected component lives under `src/` (the server also uses `src/` when your project has a `src` folder), otherwise `components/<Name>.tsx` at the project root. Swipe never picks a path under `app/` for you, because Expo Router treats every file there as a route. Type a different path in the optional file field to override it; the file name must still be `<Name>.tsx`. Optionally attach a [reference image](#attach-a-reference-image-optional) with **Photo**, **Link** or **Inspiration**.
3. Optionally choose where it goes and what it receives. The **Insert at end** (the default) or **Insert at start** icon places it as the last or first child of the selected component's root element. Open **Options** and use **Props**, which takes one `name=value` per line, such as `label=Today`, `count=3` or `enabled=true`: numbers and `true`/`false` are passed as such, anything else as a string (quote a value, as in `code="42"`, to keep it a string). Names must be JavaScript identifiers (not `key`, `ref` or a reserved word), with at most 12 props; an invalid line shows its error under the field and disables **Send**.
4. Tap **Send**. Four versions come back and appear live inside the selected component. Swipe adds `<Name />` (with your props, for example `<Name label="Today" count={3} enabled />`) at the chosen end of the selected component's root JSX element, and the matching import at the top of its file. Swipe makes this edit itself; the model only writes the new component.
5. Swipe through the versions with the arrows, then tap **Keep** or **Discard**.

**What the new component may do.** It is self-contained: one named export with that name and no props, or, when you gave props, one props object that declares exactly those props as optional with your values as defaults. It may import only `react`, `react-native`, the modules the selected component's file already imports (by package name, or a relative path when the new file sits in the same folder as the parent), and the app's design-token module. A version that breaks any of these is asked for once more, and dropped if the second reply does too.

**What the selected component must look like.** It is exported from its file and has a single `return` of JSX (an element or a fragment). A component with several returns, a conditional root (`cond ? <A /> : <B />`) or a root that is not JSX is refused with a message, and its file is not touched.

**Keep and Discard.** **Discard** writes nothing. **Keep** writes the new component file and the edited parent file together, and returns one `git diff` for both. It answers `409` and writes neither file if the parent file changed since the versions were made or the new file appeared in the meantime. If writing the parent fails after the new file was written, the new file is removed and the parent is left as it was. In [pull request mode](#pull-request-mode-hand-off) both files go into the same commit.

### Attach a reference image (optional)

Under the description, Add component and New screen offer the reference inputs of the Ask composer as a short row of icon buttons (photo, link, sparkles), so the model can follow a picture as well as your words. One image can be attached at a time; a new one replaces the old one.

- **Photo** (photo icon, label `Attach a photo`) opens the photo library through your app's [`pickImage`](#optional-props) prop. It is shown only when the app passes `pickImage`.
- **Link** (link icon, label `Attach a link screenshot`) opens a field for a URL (with `https://`). Tap the send arrow and the Swipe server screenshots the page in Google Chrome on the Mac, or fetches the frame of a [Figma link](#figma-links), and attaches it.
- **Inspiration** (sparkles icon, label `Mobbin inspiration`) opens the [Mobbin](#mobbin-inspiration-optional) search. It is shown only when the server runs with `--mobbin`. The screen you tap is attached with its app name and Mobbin link.

A chip with a thumbnail shows what is attached (for example `Photo · 1280×960`, `Screenshot of example.com` or `Inspiration: Airbnb (Mobbin)`); tap **×** to remove it. Errors from the picker, the screenshot or Mobbin show under the buttons, and the panel still sends without an image. The app sends the image with `POST /insert` or `POST /generate/screen` as `image` (`base64` and `mimeType`), with `referenceNotes` when the screenshot came with notes (Figma frames do) and `inspiration` (`appName`, `mobbinUrl`) for a Mobbin screen; the prompt names a Mobbin screen as data and asks for its layout and patterns only, as in Ask. In Add component an image can be combined with an Open UI, Reusables or Luce pick; with Open UI, your image is sent instead of the snippet's own image.

The controls have the test IDs `insert-image`, `insert-url`, `insert-inspiration`, `insert-url-input`, `insert-url-send`, `insert-image-chip`, `insert-image-remove` and `insert-image-error`, and the same with `screen-` in New screen.

Not yet verified on a simulator or phone. The request fields and the panel helpers are covered by unit tests, and the server routes already accepted these fields. Please open an issue if a step fails.

### Start from an Open UI snippet

[Open UI](https://github.com/21ar/open-ui) is a public library of SwiftUI interaction snippets from real apps (169 snippets on 2026-12-22). Each has a guide, SwiftUI source and images. Swipe uses them as a starting point: the component you get is written fresh in React Native.

1. Select the component, open **Scope** and tap **Add component**.
2. Tap the **Open UI** icon. Search titles, apps, categories and tags, or leave the box empty to browse the first 24 snippets. Each row shows a thumbnail, the title, the app and its tags.
3. Tap a result. The name is filled from the title in PascalCase unless you already typed one (`List Item Accordion Expand Interaction` becomes `ListItemAccordionExpand`; names keep the first 4 words and at most 24 characters, cut at a word boundary, with `OpenUiComponent` as the fallback). The description is filled when it is empty; text you typed is never replaced. A chip reads `Open UI: <title> — <app>`; remove it to go back to a plain Add component.
4. Tap **Send**. Preview, **Keep** and **Discard** work as described above, with the same import rules.

If the name matches a file that already exists, the server answers `400`; edit the name and send again.

**What goes to the model.** The app sends only `openUi: { id }` with `POST /insert`. The server builds a block for the prompt with an attribution line, the snippet's short description (one line, up to 1,000 characters), the guide (up to 12,000 characters) and the Swift source (up to 24,000 characters), all marked as data, a rule to adapt the idea to React Native and not copy Swift names or branding, and a rule to build one compact component sized to a single row of the parent (a single row or a small control group, no stacked cards, lists or several groups, and a bounded height) rather than a full-screen demo. The largest image becomes the reference image, and the prompt says it is a still from the source app to use for layout and motion only. If the guide, source or image is missing, the request still works.

**Network and cache.** There is no account, token or flag, and it combines with `--lan`, `--remote` and `--pr`. The Mac must reach `raw.githubusercontent.com`. The first search downloads the catalog (about 4 MB) to `~/.swipe/openui/snippets.json`; it is refreshed after 24 hours and the older copy is used when GitHub cannot be reached. A snippet's guide and image are cached the first time you send it. `SWIPE_OPENUI_CACHE_DIR` overrides the folder, the cache is shared by every app of the same user, and it is safe to delete.

**Routes.** `POST /openui/search` sits behind the same token check as every other route and returns 12 results by default, up to 24 with `limit`.

**Limits.** The catalog download gives up after 30 seconds, a guide or image after 15 seconds each, and the whole lookup on **Send** after 30 seconds; the lookup runs before the versions start. Images must be PNG or JPEG and at most 4 MB. Only snippets are used, not shots, storyboards, motion, app sites or videos. It works in Add component, [Ask](#open-ui-in-ask) and [New screen](#new-screen-expo-router).

**Licensing and attribution.** The Open UI repository has no license file. Swipe does not vendor or copy it into this repository, the package or your app; it is fetched at run time and cached in your home folder. The Swift is reference data only, the kept component is new React Native code, and each prompt credits Open UI and the source app.

**Privacy.** Your search text is not sent to GitHub. The chosen snippet's short description, guide, Swift source and image go to the model with your description.

Checked on the iOS simulator on 2026-12-23, not on a phone. If a step fails for you, open an issue.

### Start from a React Native Reusables component

[React Native Reusables](https://github.com/founded-labs/react-native-reusables) (RNU) is an MIT-licensed registry of copy-paste React Native components (37 pickable items on 2026-12-22). Swipe uses an item as a starting point: the component you get is adapted fresh, not a copy of the upstream file.

1. Select the component, open **Scope** and tap **Add component**.
2. Tap the **Reusables** icon. Search by name, title or description, or leave the box empty to browse, and use the Components/Blocks filter to narrow the list. Each row shows the title, the kind and the description.
3. Tap a result. The name is filled from the title in PascalCase unless you already typed one (`Sign In Form` becomes `SignInForm`). Names keep the first 4 words and at most 24 characters. An `Example` suffix is added when the name would collide with a parent import or a React Native primitive, and `OpenUiComponent` is the fallback. The description is filled when it is empty; text you typed is never replaced. A chip reads `Reusables: <title> — <component|block>`; remove it to go back to a plain Add component.
4. Tap **Send**. Preview, **Keep** and **Discard** work as described above, with the same import rules.

**What goes to the model.** The app sends only `reusables: { name }` with `POST /insert`. The server builds a block for the prompt with an attribution line, the item's summary, its original packages, its source (up to 16,000 characters) and up to 3 dependencies (up to 6,000 characters each, 12,000 combined), all marked as data, and a rule to recreate the component in React Native and not copy names or branding. No image is attached. If a dependency is missing, the request still works. A one-line MIT comment crediting the item and its docs page is prepended to the kept file.

**Network and cache.** There is no account, token or flag. The Mac must reach `raw.githubusercontent.com`. The first search downloads the catalog (about 29 KB) to `~/.swipe/reusables/nativewind.json`; it is refreshed after 24 hours and the older copy is used when GitHub cannot be reached. An item is cached under `~/.swipe/reusables/items/` the first time you send it. `SWIPE_REUSABLES_CACHE_DIR` overrides the folder, and it is safe to delete.

**Routes.** `POST /reusables/search` sits behind the same token check as every other route and returns 12 results by default, up to 48 with `limit`.

**Limits.** The catalog download gives up after 15 seconds, an item after 10 seconds, and the whole reference lookup on **Send** after 20 seconds; the lookup runs before the versions start. It works in Add component only, not in Ask or New screen.

**Licensing and attribution.** RNU is MIT licensed. Swipe does not vendor it into this repository, the package or your app; it is fetched at run time and cached in your home folder. The kept file starts with a one-line comment crediting the item and its docs page with `MIT License, Copyright (c) 2025 Founded Labs`. Attribution: `React Native Reusables, MIT License, Copyright (c) 2025 Founded Labs — https://github.com/founded-labs/react-native-reusables/blob/main/LICENSE`. To install the original component instead, run `npx @react-native-reusables/cli@latest add <name>`.

**Privacy.** Your search text is not sent to GitHub. The chosen item's source and dependencies go to the model with your description.

Checked on the iOS simulator on 2026-12-23, not on a phone. If a step fails for you, open an issue.

### Start from a Luce component

[Luce](https://luceui.dev) is a set of MIT-licensed animated components for AI-app states (8 components on 2026-12-22). Swipe uses one as a starting point: the component you get is adapted fresh with React Native's built-in `Animated`, not the Skia original.

1. Select the component, open **Scope** and tap **Add component**.
2. Tap the **Luce** icon. Search by name or description, or leave the box empty to browse. Each row shows the name, the package and the description.
3. Tap a result. The name is filled from the title in PascalCase unless you already typed one. Names keep the first 4 words and at most 24 characters, and an `Example` suffix is added when the name would collide with a parent import or a React Native primitive. The description is filled when it is empty; text you typed is never replaced. A chip reads `Luce: <name> — @luce-ui/<slug>`; remove it to go back to a plain Add component.
4. Tap **Send**. Preview, **Keep** and **Discard** work as described above, with the same import rules.

**What goes to the model.** The app sends only `luce: { slug }` with `POST /insert`. The server builds a block for the prompt with an attribution line, the component's summary, its prompt (up to 8,000 characters) and its motion guidance (up to 4,000 characters), all marked as data, and a rule to recreate the component in React Native with the allowed imports and the built-in `Animated` API. A reply that loads Reanimated or worklets is dropped. No image is attached. If the prompt or motion guidance is missing, the request still works. A one-line MIT header comment is prepended to the kept file.

**Network and cache.** There is no account, token or flag. The Mac must reach `luceui.dev`. The catalog (`llms.txt`) is downloaded to `~/.swipe/luce/llms.txt`; it is refreshed after 24 hours and the older copy is used when luceui.dev cannot be reached. A component's prompt and motion guidance are cached under `~/.swipe/luce/` (`prompts/<slug>.md` and `motion.md`) the first time you send it. `SWIPE_LUCE_CACHE_DIR` overrides the folder, and it is safe to delete.

**Routes.** `POST /luce/search` sits behind the same token check as every other route and returns 12 results by default, up to 24 with `limit`.

**Limits.** The catalog download gives up after 10 seconds, a prompt or motion file after 10 seconds, and the whole reference lookup on **Send** after 20 seconds; the lookup runs before the versions start. A non-text response is treated as missing. It works in Add component only, not in Ask or New screen.

**Licensing and attribution.** Luce is MIT licensed. Swipe does not vendor it into this repository, the package or your app; it is fetched at run time and cached in your home folder. The kept file starts with a one-line comment crediting the component. Attribution: `Luce, MIT License, Copyright (c) 2026 Arcangelo Fiore — https://github.com/arkaf/luce/blob/main/LICENSE`. To install the real component instead, run `npx expo install @luce-ui/<slug>`.

**Privacy.** Your search text is not sent to luceui.dev. The chosen component's prompt and motion guidance go to the model with your description.

Checked on the iOS simulator on 2026-12-23, not on a phone. If a step fails for you, open an issue.

## New screen (Expo Router)

In an Expo Router app, Swipe can generate a new route screen. React Navigation apps are supported with one navigator in the root layout; see **React Navigation apps** below.

1. Open **Scope** in the pill, tap **Whole app**, then **New screen**.
2. Enter a route slug (lowercase letters, digits and dashes, like `promo`; the default is `new-screen`) and describe the screen. Optionally attach a [reference image](#attach-a-reference-image-optional) with **Photo**, **Link** or **Inspiration**, or pick an Open UI snippet with the **Open UI** icon (see **Open UI in New screen** below). Then tap **Send**.
3. Four screens come back. The chosen one is shown full-screen inside Swipe's own overlay, with a fixed strip at the bottom: arrows to move between versions, **Keep** and **Discard**.
4. **Keep** writes `app/<route>.tsx` (or `src/app/<route>.tsx` when your router lives in `src/app`) and adds a link to it on the home screen, `app/index.tsx`, when it can (see **Home screen link** below). The kept card says `Linked from app/index.tsx` or `Not linked: <reason>`, and **View diff** shows every file Keep wrote. **Open /<route>** closes the panel and opens the new screen. **Discard** writes nothing.

**What Swipe expects.** The app has `app/_layout.tsx` or `src/app/_layout.tsx`. Each screen is one self-contained file that exports a default component with no props, and imports only `react`, `react-native` and the packages your root layout already imports. The preview uses the modules your root layout has loaded, so a screen that imports anything else is dropped before it is shown. The layout that `new` creates imports `react-native-safe-area-context`, so New screens in a generated app can use its `SafeAreaView` and `useSafeAreaInsets`; because that layout hides the Stack header, each new screen always draws its own title and a visible **Back** control at the top (it goes back when it can, otherwise to `/`). While Swipe is on, its overlay takes taps for selection, so controls on the screen, the **Back** control included, respond only after you turn Swipe off (tap the round Swipe button, or **More → Turn off Swipe**).

**Home screen link.** On **Keep**, Swipe reads `app/index.tsx` (or `src/app/index.tsx`) as it is at that moment, so edits you made to it while the versions were generating are kept, not refused. If the home screen already renders a text link such as `<Link href="/stats" style={styles.link}>Stats →</Link>`, Swipe copies the last such link right after it with `href="/<route>"` and a label made from the slug (`weekly` becomes `Weekly →`, `weekly-report` becomes `Weekly report →`), so the new link keeps the same style. It does not copy a link inside a condition or a list, or one with its own `testID`, `id`, `key`, `ref`, accessibility label or `on…` handler. Otherwise it adds `<Link href="/<route>">…</Link>` as the last child of the home screen's root element. It adds `import { Link } from 'expo-router';` only when `Link` is not imported yet. The route file and the home file are written together (both or neither), shown in one diff and, in pull request mode, recorded in one commit.

Swipe skips the link, writes only the route file and gives the reason on the kept card when:

- there is no `index.tsx` in the router folder (for example the home screen is `app/(tabs)/index.tsx` or `app/index.js`);
- the home screen returns `<Redirect>`, `<Text>`, a navigator or outlet (`<Stack>`, `<Tabs>`, `<Slot>`, `<Drawer>`), an element that takes no children (such as `<Image>` or `<FlatList>`) or any self-closing element (such as `<View />`);
- it has more than one return or a conditional root;
- it already links to `/<route>`;
- `Link` is imported from another module or declared in the file, or the file does not parse.

In those cases add the link where you want it yourself; **Open /<route>** still works. A skip never blocks **Keep**.

**Open /<route>** uses the `router` from the `expo-router` import in your root layout; Swipe does not import `expo-router` itself. When the layout has no such import, the card shows `Open /<route> in the app` instead, and you open that path yourself (in Expo Go on the simulator, `xcrun simctl openurl booted 'exp://127.0.0.1:8081/--/<route>'`). If you tap **Open /<route>** before Fast Refresh has picked up the new file (usually within a second), Expo Router shows its unmatched-route screen; go back and tap again.

With Expo Router typed routes on, `href="/<route>"` can fail `tsc` until the route types are regenerated on the next Metro start or file change.

**Open UI in New screen.** The **Open UI** icon (`screen-openui-toggle`) opens the same inline search as in [Add component](#start-from-an-open-ui-snippet). Tapping a result shows a chip `Open UI: <title> — <app>` with **×** to remove it, and fills the description with the snippet's title and summary only when the description is empty (or still holds an earlier pick's text); text you typed is never replaced. The app sends only `openUi: { id }` with `POST /generate/screen`. The server looks the snippet up before the versions start and adds an attribution line, its short description, guide and Swift source to the prompt as data, with a rule to use the pattern only as inspiration for the screen's layout, interaction and motion and not to copy its branding, copy, logos or exact visuals. All other New screen rules (default export, no props, allowed imports, the **Back** control) still apply. The snippet's largest image is attached only when you have not attached a **Photo**, **Link** or **Inspiration** image; your image wins. A snippet that is not in the catalog answers `400 unknown Open UI snippet`, a GitHub failure `502` and a timeout `504`; nothing is generated in those cases. Covered by unit and route tests; not yet run on a simulator or phone.

**Conflicts and limits.** If the route file already exists, Send is refused with a message; if it appears between generation and **Keep**, Keep answers `409` and writes nothing, the home screen included. Apps with neither Expo Router nor a React Navigation root layout (below) get a clear message from the server and no file is written. Apart from the home screen link, Swipe does not add the new route to your tabs or menus.

**React Navigation apps.** Without `app/_layout.tsx` or `src/app/_layout.tsx`, New screen works when the app's root layout (the file Swipe uses for **Navigation**, such as `src/RootLayout.tsx` or `App.tsx`) renders a React Navigation navigator such as `<Tab.Navigator>`. The slug names the screen: `weekly-plan` becomes `WeeklyPlanScreen`, written to `src/screens/WeeklyPlanScreen.tsx` with a default export and no props. The screen may import `react`, `react-native` and the packages the layout imports, including `@react-navigation/*`; it does not call `useNavigation` or `useRoute`, because the preview runs outside the navigator. When the layout hides the header (`headerShown: false`), the screen draws its own title and a **Back** control that reads the navigation object from `NavigationContext` and goes back when it can.

On **Keep**, Swipe reads the layout as it is at that moment and registers the screen in it: it adds `<Tab.Screen name="WeeklyPlan" component={WeeklyPlanScreen} />` right after the navigator's last `<Tab.Screen>` and `import WeeklyPlanScreen from './screens/WeeklyPlanScreen';` after the last import. When the navigator has a param list type, as in `createBottomTabNavigator<TabParamList>()`, Keep also adds `WeeklyPlan: undefined` to that type, in the layout or in the project file it is imported from; if it cannot, the kept card says what to add. All these files are written together or not at all, in one diff. The kept card says `Linked from src/RootLayout.tsx` or `Not linked: <reason>`. Swipe skips the registration, writes only the screen file and gives the reason when the layout:

- renders no navigator, more than one, or one nested in another;
- renders a navigator not created in the same file with `createNativeStackNavigator`, `createBottomTabNavigator` or `createDrawerNavigator`;
- has no `<X.Screen>` element in the navigator (an empty or self-closing navigator), or builds its screens in code (for example with `.map`);
- already imports or declares the screen's name, already has a screen with that route name, or does not parse.

Then add the screen to your navigator yourself.

Add component and New screen are covered by unit and route tests with fake Nexus replies. On 2026-12-23 they were checked through the UI on the iOS simulator with an app built from `expo-swipe` 0.7.0: Ask and Add component from Reusables, Luce and Open UI, New screen previews and Keep with its home-screen link. Later that day they were checked again on the same simulator with a package packed from `main` (0.8.0): `new --prompt` generated components under `src/components/`, every New screen preview showed a visible **Back** control, **Keep** wrote `app/weekly.tsx` and the kept card came back after Expo Router remounted the app with `Linked from app/index.tsx` and **Open /weekly**, which opened the screen, and **Back** returned home. An Open UI pick was named `ListItemAccordionExpand` and all four versions rendered, but the adapted piece was still a multi-group list that made the parent row tall; the insert prompt now asks for one piece sized to a single parent row. On 2026-12-23 the icon-first panels, the reference icon row, placement start and props (`label=Today`) on an Open UI pick, and its compact single-group result were checked the same way on a package packed from `main` (cut as 0.9.0). They have not yet been checked on a physical phone. Please open an issue if a step fails.

**Remaining blockers.** Not verified, and not claimed to work:

- a pass on a physical iPhone (only the simulator has been checked);
- a live Mobbin pass, which needs a Mobbin Pro account (`--mobbin` is off by default);
- Windows, which is untested and out of scope;
- gluestack Patterns, which are not integrated because of their terms of service.

## What Swipe expects from your code

- **Components are exported** from files inside your project root. Swipe selects the nearest exported component around the view you tapped.
- **One file per change.** A kept version rewrites the component's source file, so every place that component is used changes together.
- **Versions reuse your imports.** A generated version may only import modules the file already imports, plus `react`, `react-native` and the app's [design-token](#design-tokens) module. It must keep the same hooks in the same order, which is how your screen state survives while you swipe.
- **Versions keep the file's exports.** A generated version keeps the original export kind and name of the component (`export default` or named), keeps every other export of the file (types, constants, helper components) with the same name and kind, and must parse as a whole file. A reply that breaks any of these is asked for once more, and dropped if the second one does too.
- **Direct style controls work on literals.** Colour, size and spacing controls edit literal values in `StyleSheet.create`. Values that use the app's detected [design tokens](#design-tokens) are rewritten the same way. Any other expression is not previewed, and the model changes it on Keep.
- **App-wide Theme** looks for a source file named like `theme`, `colors` or `palette` that exports colour literals. **Navigation** looks for a root layout named `_layout`, `RootLayout` or `App`. **New screen** needs an Expo Router root layout at `app/_layout.tsx` or `src/app/_layout.tsx`, or a root layout that renders one React Navigation navigator.

## Before you ship

The Babel plugin does nothing in a production bundle: it checks `api.env('production')` (true when `NODE_ENV` or `BABEL_ENV` is `production`, as in `expo export` and EAS production builds) and returns without transforming anything, so no `__swipeWrap` calls or metadata end up in the output. The plugin still has to be loadable from `babel.config.js`, so guard it there as well — that also lets you drop `expo-swipe` from production installs. Remove `api.cache(true)` when you add the guard: `api.env` sets the cache itself, and Babel stops with `Caching has already been configured` when a config uses both.

For an Expo app:

```js
const path = require('path');
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [path.dirname(require.resolve('expo/package.json'))],
});

module.exports = function (api) {
  if (api.env('production')) {
    return { presets: [expoPreset] };
  }
  const swipePluginModule = require('expo-swipe/babel');
  const swipePlugin = swipePluginModule.default ?? swipePluginModule;
  return {
    presets: [expoPreset],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
```

For a bare React Native app:

```js
module.exports = function (api) {
  if (api.env('production')) {
    return { presets: ['module:@react-native/babel-preset'] };
  }
  const swipePluginModule = require('expo-swipe/babel');
  const swipePlugin = swipePluginModule.default ?? swipePluginModule;
  return {
    presets: ['module:@react-native/babel-preset'],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
```

`init` and `new` load `SwipeProvider` with `require` behind `__DEV__`, so neither its controls nor its code end up in a production bundle:

```tsx
const SwipeRoot = __DEV__ ? require('expo-swipe').SwipeProvider : Fragment;
```

**Set up with 0.11.2 or earlier?** Those versions wrote `import { SwipeProvider } from 'expo-swipe'` and `__DEV__ ? SwipeProvider : Fragment`. Swipe never runs in production that way either, but about 0.3 MB of its unused code stays in the bundle. Delete the `import` and change the second line to the one above, keeping `'expo-swipe/expo'` if that is what you imported.

Measured with `expo export -p ios --no-bytecode` on a new Expo SDK 58 app: 2.46 MB without Swipe, 2.46 MB with the `require`, and 2.77 MB with the `import`.

Keeping `expo-swipe` in `devDependencies` makes it harder to ship by accident.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Tapping a component selects nothing | The Babel plugin is not active. Run `npx expo-swipe doctor`; check `babel.config.js`, then `npx expo start --clear` (Expo) or `npx react-native start --reset-cache` (bare) |
| `Cannot find module 'babel-preset-expo'` | Resolve the preset through `expo` as shown in the Expo step 2, or use `module:@react-native/babel-preset` in a bare app |
| `Unable to resolve module expo` or `expo-ai` | You imported `SwipeProvider` from `expo-swipe/expo` in an app without Expo or without `expo-ai`. Use `'expo-swipe'` (bare app or Expo app without `expo-ai`), or install `expo-ai` with `npx expo install expo-ai` (Expo app with on-device features). `npx expo-swipe doctor` flags this |
| The Swipe pill says the server cannot be reached | The server is not running, or on a phone it was started without `--lan` / `SWIPE_LAN=1` |
| The microphone shows `Voice unavailable` | Pass `voice` to `SwipeProvider` |
| The photo and camera icons do nothing | Pass `pickImage` to `SwipeProvider` |
| Theme shows four themes but your app does not change | Pass `applyTheme` to `SwipeProvider` |
| Requests return 401 on a phone | The `/swipe-token` Metro route is missing, or `--token-file` does not match the path Metro reads |
| Versions never arrive | The workers have not finished warming, or the model refused. The server terminal prints the reason, for example `the API rejected your key or login`. `There's an issue with the selected model` means your account cannot use it: start Swipe with another `--model`. With `--model auto`, check that `nexus claude status` reports `Connection: on` |
| Buttons, links or the **Back** control on a screen do nothing while Swipe is on | Expected: Swipe's overlay takes taps to select components. Turn Swipe off (the round Swipe button, or **More → Turn off Swipe**) and tap again |
| Keep is refused | The file changed on disk after the versions were generated. Send the request again |
| Fewer than four versions appear, or a version is missing | Swipe dropped a reply that would not fit the file: wrong syntax, an import the file does not allow, different hooks, or a changed module contract (`export default` vs named export, or another export of the file removed or renamed). Swipe first asks once more for that version with the reason, and drops it only if the second reply does not fit either; a request that fails or times out is not asked again. The server terminal prints one `[swipe] <kind> candidate dropped: <reason>` line for each dropped reply, with the last reason (`redesign` for Ask, `insert` for Add component, `screen` for New screen, `app` for Theme and Navigation). Send the request again |
| No request chips in a bare React Native app | Expected: on-device suggestions need Expo (`expo-swipe/expo` with `expo-ai`) |
| No sparkles (**Inspiration**) icon in **Ask** | The server was started without `--mobbin` / `SWIPE_MOBBIN=1` |
| `Mobbin is not connected. Run 'npx expo-swipe mobbin login' on the computer running Swipe.` | No saved Mobbin login. Run `npx expo-swipe mobbin login` on the Mac running the server |
| `Mobbin rate limit reached. Try again later.` | Mobbin allows 60 requests per 60 seconds per user. Wait for the time in the server's `Retry-After` response header (the seconds Mobbin asked for, or 60), then search again |
| `Mobbin rejected the saved login. Run 'npx expo-swipe mobbin login' again.` | Mobbin answered `401` even after Swipe tried to refresh the login, for example because it was revoked. Run `npx expo-swipe mobbin login` again |
| `unknown Mobbin screen` when picking a result | The search is more than 10 minutes old or the server restarted. Search again |
| `Mobbin did not answer in time` or `Could not reach Mobbin` | Mobbin took more than 30 seconds or could not be reached from the Mac. The saved login is kept; search again |
| `Mobbin returned screens in an unexpected format` | Mobbin changed the shape of its search results. Update `expo-swipe`, or open an issue if you are on the latest version |
| **Open UI** shows an error and no results | The Mac could not reach `raw.githubusercontent.com` within 30 seconds and has no cached catalog. Check the connection and retry; Add component still works without a snippet. |
| **Send** answers `unknown Open UI snippet` | The snippet is no longer in the refreshed catalog. Search again and pick another. |
| **Send** fails with a network error or timeout after you picked a snippet | The Mac could not download the Open UI catalog and has no cached copy. A guide or image that does not arrive never fails **Send**; the versions are made without it. Check the connection to `raw.githubusercontent.com` and retry. |
| **Reusables** shows an error and no results | The Mac could not reach `raw.githubusercontent.com` within 15 seconds and has no cached catalog. Check the connection and retry; Add component still works without an item. |
| **Send** answers `unknown React Native Reusables component` | The item is no longer in the refreshed catalog. Search again and pick another. |
| **Send** answers `choose one reference: openUi, reusables or luce` | More than one reference is selected (Open UI, Reusables or Luce). Remove the extra chips. |
| **Send** fails with a network error or timeout after you picked a Reusables item | The item could not be downloaded and there is no cached copy. Check the connection to `raw.githubusercontent.com` and retry. |
| **Luce** shows an error and no results | The Mac could not reach `luceui.dev` within 10 seconds and has no cached catalog. Check the connection and retry; Add component still works without a component. |
| **Send** answers `unknown Luce component` | The component is no longer in the refreshed catalog. Search again and pick another. |
| **Send** fails with a network error or timeout after you picked a Luce component | The catalog could not be downloaded and there is no cached copy. Check the connection to `luceui.dev` and retry. |

## Updating Swipe

```sh
npm install --save-dev expo-swipe@latest
```

Restart Metro with `npx expo start --clear` (Expo) or `npx react-native start --reset-cache` (bare) after updating. If you use `expo-swipe/expo`, keep `expo-ai` installed.
