# expo-swipe

[![npm version](https://img.shields.io/npm/v/expo-swipe.svg)](https://www.npmjs.com/package/expo-swipe)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Tap any component in your running Expo or React Native app, describe a change in a sentence, and swipe through four live redesigns. Keep the one you like and it lands in your code as a clean diff.

Swipe is a development tool for Expo SDK 58 and bare React Native apps: a Babel plugin that tags your components, a floating pill menu inside your app, and a local server on your Mac that asks a model for the redesigns: Claude Code with your own login or API key, Fireworks Nexus, a local model, or Apple's on-device model. It is not meant to ship in a release build.

- Full guide: [Using Swipe in your own Expo or React Native app](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md)
- Hand-off guide: [Handing a build to a designer with Swipe](https://github.com/airowe/swipe/blob/main/docs/HANDOFF.md)
- Releases: [CHANGELOG.md](https://github.com/airowe/swipe/blob/main/CHANGELOG.md) and [GitHub releases](https://github.com/airowe/swipe/releases)

**Releases:** `expo-swipe` 0.11.2 clears the outline and its label when you keep a Delete. 0.11.1 fixes Swipe on Android: the outline sits on the selected component, the keyboard no longer covers the menu, and sliders follow the finger for the whole drag. 0.11.0 is a security and reliability release. Web pages can no longer reach the server on your Mac in the default mode, a paired phone can no longer read `.env` or edit config files such as `metro.config.js`, and remote mode blocks more of Metro's developer routes. Delete removes only the usage you tapped. Swipe's controls work with VoiceOver, TalkBack and large text, and there are many fixes to Ask, Style, `init` and `doctor`. 0.10.0 adds Open UI references to New screen and Ask: pick a snippet to inspire a whole generated screen or the redesign of the selected component, with the snippet's image used only when you have not attached your own. A version whose reply fails the checks is now asked for once more with the exact reason, and Theme and Navigation log dropped candidates like the other flows. 0.9.0 adds icon-first panels that leave more of the app visible: Add component and New screen use a one-line header with a close icon, icon buttons for Open UI, Reusables and Luce, placement chips and an Options toggle for Props and File; Ask, App and the kept card use shorter status lines and icon actions. 0.9.0 also adds placement and props in Add component, reference images in Add component and New screen, per-component Ask memory, New screen for React Navigation apps, and compact Open UI pieces. 0.8.0 makes Fireworks Nexus optional: Swipe works with a plain Claude Code login or your own API key, `--model` picks the model, and `--model apple` tries Apple's on-device model (experimental). A rejected key or login is now reported at once. 0.7.0 adds the prototype loop — `expo-swipe new` (a new Expo Router app with Swipe wired and its first screens generated from a prompt), **Add component** (from a description or an Open UI, React Native Reusables or Luce reference), **New screen** (generates a route, links it from the home screen on Keep and offers an Open button), and Mobbin inspiration with `--mobbin` — and fixes design tokens for default-export theme modules, the scaffold's web peer pins, generated-app headers and safe areas, and multi-file reply parsing. 0.6.2 fixes a failed-login lockout bypass in `--lan` and `--remote`, makes `doctor` checks stricter (Babel preset resolution, config parsing, installed version, Metro on the port), and tightens the export contract, symlink writes, `init` refusal message and pack/release checks. 0.6.1 makes kept versions keep the file's module contract and writes kept files atomically. 0.6.0 adds the `init` and `doctor` setup commands. One-link remote hand-off, Metro through the tunnel, persistent pairing and multiple devices ship from 0.5.0; 0.5.1 adds two remote-mode security fixes, so use it for `--remote`.

## Requirements

Required:

- macOS with Xcode and an iOS simulator, with an Expo SDK 58 app running in Expo Go or a development build on the simulator, or a bare React Native app built with Xcode
- Node.js 22 or newer and npm
- git, with your app in a git repository, so every kept change is a reviewable diff (`init --write` also checks the git status of the files it edits)
- [Claude Code](https://code.claude.com/docs/en/setup) CLI (`claude` on your `PATH`): install with `curl -fsSL https://claude.ai/install.sh | bash` (see https://code.claude.com/docs/en/setup), then run `claude` once to sign in. An API key or a local model works too: see [Choose a model](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#choose-a-model)

Needed only for the features that use them:

- `whisper-cli` for voice input and Google Chrome for link screenshots
- [GitHub CLI](https://cli.github.com) (`gh` on your `PATH`) signed in, for pull request mode (`--pr`)
- `cloudflared` (`brew install cloudflared`) for remote mode (`--remote`), which tunnels the server and a credential-protected Metro proxy
- `FIGMA_TOKEN` (or `--figma-token-file`) for Figma frame links
- A [Mobbin](https://mobbin.com) account on a Pro, Team or Enterprise plan for Mobbin inspiration (no extra package to install; connect with `npx expo-swipe mobbin login`)
- Network access from the Mac to `raw.githubusercontent.com` for Open UI in Add component and Ask (no account or token; downloads are cached under `~/.swipe/openui/`)
- Network access from the Mac to `raw.githubusercontent.com` for React Native Reusables in Add component (no account or token; downloads are cached under `~/.swipe/reusables/`)
- Network access from the Mac to `luceui.dev` for Luce in Add component (no account or token; downloads are cached under `~/.swipe/luce/`)
- An iPhone on the same Wi-Fi as the Mac with Expo Go, for LAN mode on a real phone

## Install

Run these commands from your app folder (the folder that contains your `package.json`, and the folder you pass to `--root` and the Babel plugin's `root`).

```sh
npm install --save-dev expo-swipe
```

For an Expo app, `npx expo install expo-ai` from the same folder too if you want on-device request chips and transcript cleanup, and import `SwipeProvider` from `expo-swipe/expo`. A bare React Native app needs no Expo packages and imports `SwipeProvider` from `expo-swipe`. Metro needs no extra configuration in either app.

## Quick setup: init and doctor

From your app folder:

```sh
npx expo-swipe init            # dry run: prints unified diffs
npx expo-swipe init --write    # applies safe edits and runs doctor
npx expo-swipe doctor          # read-only check with one-line fixes
```

The quick setup and the manual steps under Setup are alternatives: if `init --write` succeeds, skip the manual Babel plugin and `SwipeProvider` steps and go straight to starting the server. If Metro was already running, restart it with a clean cache after `init --write`: `npx expo start --clear`.

`init` creates or edits the Babel config, wraps the root component (`src/app/_layout.tsx`, `app/_layout.tsx` or `App.tsx`) in `<SwipeProvider>` behind `__DEV__`, and uses `expo-swipe/expo` only when `expo-ai` is installed (otherwise the main `expo-swipe` entry). Add `--lan` for the Metro `/swipe-token` route and `.swipe-token` in `.gitignore`, `--remote` for `app.json`'s `expo.scheme`, `.swipe-token` in `.gitignore` and the install commands for `expo-dev-client` and `cloudflared`, and `--pr` to check `gh`. It never installs packages, runs a package manager, edits native folders, stages or commits. `init --write` refuses to overwrite an existing target file that is untracked or has uncommitted changes in git: it names the files, writes nothing and exits 1. Commit those files first, or pass `--force` to overwrite them anyway. A second run plans nothing. Unparseable or computed shapes are left untouched and printed as manual steps. `doctor` checks the package version, Babel plugin, `SwipeProvider` guard and entry, git repository, `claude`, Nexus, and the mode-specific pieces; `--json` prints JSON and the exit code is 0 only when every applicable check passes. The server prints the same one-line fix at startup for a missing piece of `--lan`, `--remote` or `--pr`.

## Create a new app from scratch

From the folder that should contain the new app:

```sh
npx expo-swipe new my-app --prompt "a habit tracker with today and stats screens"
```

`new` scaffolds a minimal Expo SDK 58 Expo Router app in `my-app` with Swipe already set up: `package.json` (with `expo-swipe` as a dev dependency), `app.json`, `babel.config.js` with the Swipe Babel plugin, `tsconfig.json`, `.gitignore`, `app/_layout.tsx` with `SwipeProvider` behind `__DEV__` inside a `SafeAreaProvider` and the Stack header hidden, a placeholder `app/index.tsx` and a `src/theme.ts` theme module. It runs `npm install` by default and commits the scaffold to a new git repository. With `--prompt`, it sends your description to the model in a `claude` call (`claude` must be set up as under Requirements) for the first screens, theme and components. The reply is checked before anything is written (only `app/index.tsx`, other `app/<route>.tsx` routes and `src/` files; no changes to the scaffold's config files or `app/_layout.tsx`; every route default-exports a component; at least one file under `src/components/`; only `react`, `react-native`, packages in `package.json` other than the web-only `react-dom` and `react-native-web`, and relative imports; every file parses and compiles). Files that pass are written together with rollback and committed. A reply that fails a check is sent back once with the reason; if the second reply fails too, nothing is written, `new` exits 1 with the file and the last reason, and the scaffold stays runnable.

`--no-install` skips `npm install`, `--dry-run` prints the planned files and commands and writes, runs and asks nothing, and `--force` writes the scaffold files into a non-empty folder while keeping its other files (without it, `new` refuses a non-empty folder). `new` does not start Metro or a simulator; it prints the next steps:

```sh
cd my-app
npx expo start --ios
npx expo-swipe        # in a second terminal, from my-app
```

The new app needs no `init`: Swipe's in-app flows work in it as soon as the server and the app are running, including **Add component** and, because it is an Expo Router app, **New screen**. Full details: [Create a new app from scratch](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#create-a-new-app-from-scratch).

## Setup (Expo)

1. Add the Babel plugin in `babel.config.js` (or run `npx expo-swipe init --write`):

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

   Resolving `babel-preset-expo` through `expo` works in a fresh Expo app, where the preset is nested under `node_modules/expo/node_modules`. Restart Metro with a clean cache after adding it: `npx expo start --clear`.

2. Wrap your app in `SwipeProvider` (`App.tsx` or the root `_layout.tsx`):

   ```tsx
   import { SwipeProvider } from 'expo-swipe/expo';

   export default function App() {
     return (
       <SwipeProvider>
         <YourApp />
       </SwipeProvider>
     );
   }
   ```

3. Start the server from your app's folder:

   ```sh
   npx expo-swipe
   ```

   Wait for the line ending in `ready (8 workers)`, then start your app as usual (`npx expo start`; add `--clear` the first time after adding the Babel plugin).

Upgrading from 0.1.x: the main `expo-swipe` entry no longer loads `expo` or `expo-ai`. Change the import to `expo-swipe/expo` to keep on-device features.

## Setup (bare React Native)

These manual steps are an alternative to Quick setup above: use one or the other. Run commands from your app folder.

1. In `babel.config.js`, keep the React Native preset and add the Swipe plugin:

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

   Restart Metro with `npx react-native start --reset-cache`.

2. Wrap your app in `SwipeProvider` from the main entry:

   ```tsx
   import { SwipeProvider } from 'expo-swipe';
   ```

   Do not import `expo-swipe/expo` in a bare app: that entry requires `expo` and `expo-ai`.

3. Start the server from your app's folder (`npx expo-swipe`), then build and run the app as usual (`npx react-native run-ios`). On-device request chips and transcript cleanup are unavailable without Expo; everything else works the same way.

## CLI

```
npx expo-swipe [options]
npx expo-swipe doctor [--root <dir>] [--lan] [--remote] [--pr] [--mobbin] [--metro-port <n>] [--model <name>] [--json]
npx expo-swipe init [--root <dir>] [--lan] [--remote] [--pr] [--metro-port <n>] [--write] [--force]
npx expo-swipe mobbin login|status|logout [--json]
npx expo-swipe new <dir> [--prompt <text>] [--model <name>] [--no-install] [--dry-run] [--force]

  --root <dir>         App folder to edit (default: current directory; env SWIPE_ROOT)
  --port <n>           Port to listen on (default: 4318; env SWIPE_PORT)
  --lan                Listen on all network interfaces for a phone on the same Wi-Fi (env SWIPE_LAN=1)
  --token-file <path>  Where to write the LAN token (default: .swipe-token; env SWIPE_TOKEN_FILE)
  --pool-size <n>      Number of warm model workers (default: 8; env SWIPE_POOL_SIZE)
  --ask-timeout <s>    Seconds a claude request may take before it is dropped, 10-600 (default: 90; env SWIPE_ASK_TIMEOUT)
  --model <name>       Model that writes the versions (default: auto with Nexus connected, otherwise haiku; env SWIPE_MODEL)
  --figma-token-file <path>  Read the Figma access token from a file (default: FIGMA_TOKEN env)
  --tokens <path>      Design tokens file to use (default: auto-discover; env SWIPE_TOKENS)
  --pr                 Record every Keep as one commit on a session branch and one pull request (env SWIPE_PR=1)
  --remote             Expose the server and Metro through two cloudflared tunnels with QR/link pairing (env SWIPE_REMOTE=1)
  --pair-scheme <name> App URL scheme for the pairing link (default: expo.scheme in app.json; env SWIPE_PAIR_SCHEME)
  --metro-port <n>     Local Metro port to tunnel in remote mode (default: 8081; env SWIPE_METRO_PORT)
  --device-label <name> Label for the first device that pairs in remote mode; later ones get -2, -3 (default: device-1; env SWIPE_DEVICE_LABEL)
  --mobbin             Turn on Mobbin inspiration search (env SWIPE_MOBBIN=1)
  --help               Show help
  --version            Show the version
```

A flag wins over its environment variable. `--root` must be the same folder you passed as `root` to the Babel plugin. `init`, `doctor`, `mobbin` and `new` are only recognised as the first argument; the default command still starts the server with the same flags as before. `mobbin login` connects your Mobbin account, `mobbin status` reports whether a login is saved (exit code 0 when connected, 1 when not) and `mobbin logout` deletes it. `init` has no `--mobbin` option because nothing in the app changes.

## Pull request mode

Start the server with `--lan --pr` (or `SWIPE_PR=1`) to hand a build to a designer. Every Keep still writes into the working folder and is also committed (only the files Swipe wrote, one commit per keep) to a session branch `swipe/<date>-<short id>`, pushed, and collected in one pull request against your current branch. Your checked-out branch, index and unrelated edits are untouched; a file that already had uncommitted edits skips the commit and reports it. Preflight checks the git repository, remote, branch and `gh` sign-in at start and starts with the mode off if any check fails. The Kept card shows `Added to pull request #12` or one plain failure sentence. Full guide: [docs/HANDOFF.md](https://github.com/airowe/swipe/blob/main/docs/HANDOFF.md).

## Remote mode (one-link hand-off)

For a designer who is not on your Wi-Fi, run Metro (`npx expo start --dev-client`) and start the server with `--remote --pr` (or `SWIPE_REMOTE=1`). Swipe keeps the Swipe server on `127.0.0.1`, connects to Metro there, puts a credential-protected proxy in front of Metro, starts two `cloudflared` quick tunnels (no Cloudflare account needed; if `cloudflared` is missing or Metro is not running it prints one line and keeps what it can running), and prints one hand-off link and QR code: `<scheme>://?__expo_url=<encoded Metro tunnel URL with session credential>`. Opening it loads the development build's bundle from the tunnelled Metro and pairs the app with the Swipe server in the same step (the bundle bootstrap carries a single-use 10-minute code; the token is never in a URL). Pairing is saved on the device for 24 hours, scoped to the server address and cleared when the Swipe server rejects it; reloads and relaunches stay paired. Press `p` in the server terminal for a new link for another device, `1`–`9` to revoke a device and `r` to revoke all; each device gets its own credential and label, and `--pr` records the label in the commit and pull request body. The Metro proxy requires the session credential on every HTTP request and WebSocket upgrade, rejects unauthenticated requests with `401`, blocks `/swipe-token` and Metro's debugger and open-on-this-Mac routes, enforces lockout, path checks and size caps, and forwards Fast Refresh. Stopping the server stops both tunnels and the proxy. The Metro credential is in the URL path (visible to Cloudflare's edge and anyone with the link), grants only Metro read and Fast Refresh, and never reaches the Swipe server; the development build's native dev-menu/inspector root sockets are rejected. See [docs/HANDOFF.md](https://github.com/airowe/swipe/blob/main/docs/HANDOFF.md#from-anywhere-remote-mode) and [SECURITY.md](https://github.com/airowe/swipe/blob/main/SECURITY.md).

## Design tokens

Swipe discovers the app's design tokens without configuration and uses them in generated versions and Style edits:

- **Order:** `--tokens <path>` (or `SWIPE_TOKENS`), then a W3C Design Tokens file (`*.tokens.json` or `tokens.json`, Format Module 2025.10), then a conventional theme module (`theme.ts|js`, `tokens.ts|js`, `colors.ts`, `constants/theme.ts`, `constants/Colors.ts`, …), parsed with the Babel parser and never executed.
- **Model:** colours, spacing, radii, font families/sizes/weights and shadows with their value, expression (`theme.colors.accent`, `tokens.spacing.lg.$value.value`) and import; light/dark pairs kept; capped at 120 tokens. Computed values, imports, spreads and unresolved aliases are skipped and counted. In a W3C file, a value the JSON does not hold in a form a style accepts (a `rem` dimension, a transparent or hex-less color object, a shadow object) is skipped too.
- **Use:** prompts get the tokens as labelled data with a rule to prefer them when close; versions that reference unknown tokens are rejected; only the detected token module is added to allowed imports. The Style strip shows named token colour swatches before the wheel, radius (and padding/gap) sliders snap within 1 px to token values and write the expression, existing token expressions are rewritten cleanly, and the Kept card reports `N of M values from your theme`.
- **No tokens:** nothing changes.

Verified on the iPhone 18 Pro simulator in the example app (theme tokens in a generated ProductCard and a Style token swatch edit) and in a scratch app with only a W3C `tokens.json`; with no token file the kept version used literals only and no token line appeared. Not verified: bare React Native with tokens, physical phone, dark-variant token picking.

## Figma links

In the Ask composer, tap the link icon and paste a Figma frame link (in Figma, right-click the frame and choose **Copy link to selection**). Swipe renders the frame through Figma's REST API as the reference image and adds a short summary of the frame's exact values (hex colours, radii, shadows, fonts, padding, gaps) to the model prompt; the usual shape check for image references still applies.

Create a personal access token with the **`file_content:read`** scope (read-only) following [Figma's instructions](https://developers.figma.com/docs/rest-api/personal-access-tokens/), then give it to the server with `FIGMA_TOKEN=… npx expo-swipe` or `npx expo-swipe --figma-token-file <path>`. The token stays on the Mac and is never sent to the app, logged or included in prompts. Without a token the app shows a one-line message naming `FIGMA_TOKEN` and does not screenshot the sign-in wall. Ordinary links still use Chrome screenshots.

Figma's image and node endpoints are Tier 1 (20 calls per month for View/Collab seats and Starter; 10–20 per minute for Dev/Full seats on paid plans); Swipe makes two calls per Figma link.

## Mobbin inspiration (optional)

Search Mobbin's library of real app screens from the Ask composer and attach one screen as the reference image. It is off by default and needs a Mobbin account on a Pro, Team or Enterprise plan; there is no extra package to install.

1. Connect on the Mac with `npx expo-swipe mobbin login` (opens Mobbin's sign-in page in the browser). The login is saved to `~/.swipe/mobbin.json` with file mode 0600 (`SWIPE_MOBBIN_TOKEN_FILE` overrides the path), stays on the Mac and is never sent to the app or a model prompt. Check it with `npx expo-swipe mobbin status` or `npx expo-swipe doctor --mobbin`; delete it with `npx expo-swipe mobbin logout`; revoke access on Mobbin's side at `https://mobbin.com/settings/mcp`.
2. Start the server with `npx expo-swipe --mobbin` (or `SWIPE_MOBBIN=1`).
3. In **Ask**, tap the sparkles icon (**Inspiration**, label `Mobbin inspiration`, shown only when the server runs with `--mobbin`), choose iOS or Web, search, and tap one screen. It attaches as the reference image labelled `Inspiration: <App> (Mobbin)` and cannot be switched to **Add to component**. **Add component** and **New screen** have the same **Inspiration** button.

The prompts tell the model to use the screen only for layout, hierarchy and interaction patterns, not to copy its branding, copy, logos or exact visuals. Swipe uses Mobbin's Standard Search only (0 AI credits). Mobbin allows 60 requests per 60 seconds per user (a 429 comes back with Mobbin's `Retry-After`), and its high-resolution image URLs expire after 30 days. Search text goes to Mobbin and its AI query-interpretation providers; see [Mobbin's privacy and data page](https://docs.mobbin.com/mcp/privacy-and-data). Not yet verified with a live Mobbin account on a simulator or phone.

## Add a component and New screen

**Add component** (Scope → **Add component**, with a component selected) asks for a name and a description, generates four self-contained components (one named export, no props unless you set some under **Options**, imports limited to `react`, `react-native`, the parent file's imports and the design-token module) and previews each one live as the last (or, if you choose, first) child of the selected component's root JSX element. Swipe makes the parent edit itself. **Keep** writes the new file (by default `src/components/<Name>.tsx` or `components/<Name>.tsx`, never under `app/`) and the parent together, with rollback, and answers `409` without writing if either changed. **New screen** (Scope → **Whole app** → **New screen**) works in Expo Router apps (`app/_layout.tsx` or `src/app/_layout.tsx`): it asks for a route slug and a description, previews four self-contained screens full-screen inside Swipe, and **Keep** writes the new route file, `app/<route>.tsx` or `src/app/<route>.tsx`, and adds a `<Link>` to it on the home screen (`index.tsx` in the same folder) when it can; the kept card says why when it cannot and offers **Open /<route>**. In a React Navigation app whose root layout renders one navigator, **Keep** writes `src/screens/<Name>Screen.tsx` and registers it after the navigator's last `<X.Screen>`, or says why it did not. Other apps get a clear message and no file is written. **Discard** writes nothing in either flow. Both panels take an optional reference image under the description: **Photo** (from the library, when the app passes `pickImage`), **Link** (a Chrome screenshot of a URL, or a Figma frame) and **Inspiration** (Mobbin, only with `--mobbin`); a chip shows what is attached. Both flows were checked on the iOS simulator on 2026-12-23, not on a phone. See the [full guide](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#add-a-component).

## Open UI in Add component

In **Add component**, the **Open UI** icon searches [Open UI](https://github.com/21ar/open-ui), a library of SwiftUI interaction snippets from real apps (169 snippets on 2026-12-22). Picking one asks Nexus for four fresh React Native components built from the snippet's `DESIGN.md` guide, its Swift source and its largest image. You preview and keep them like any added component.

- Picking a snippet fills the name and, when it is empty, the description. Text you typed is never replaced. A removable chip shows the choice, and the app sends only the snippet id.
- No flag, account or token. The Mac fetches from `raw.githubusercontent.com` at run time and caches under `~/.swipe/openui/` (`SWIPE_OPENUI_CACHE_DIR` overrides the folder). The catalog refreshes after 24 hours, and the older copy is used when GitHub cannot be reached.
- The Open UI repository has no license file, so nothing from it is included in the package or written to your app. The Swift is reference data only, the prompt credits the snippet, its source app and the guide link, and the kept component is new React Native code.
- Your search text is not sent to GitHub. The chosen snippet's short description, guide, Swift source and image go to the model with your description.
- **Ask** has the same **Open UI** icon in its input row. The picked snippet shows as a removable chip and goes with every request as `openUi: { id }` on `POST /redesign`, as a reference for redesigning the selected component: its layout, hierarchy, interaction and motion, not its branding, copy, logos or exact visuals. Its image is attached only when you have not attached one yourself.
- **New screen** has the same **Open UI** icon. The snippet is used as inspiration for the whole screen's layout, interaction and motion, not its branding, copy, logos or exact visuals; its image is sent only when you have not attached your own. Covered by unit and route tests; not yet run on a simulator or phone.

Add component from a snippet was checked on the iOS simulator on 2026-12-23, not on a phone; the Ask icon is covered by tests only. Steps and limits: [Start from an Open UI snippet](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#start-from-an-open-ui-snippet).

## React Native Reusables in Add component

In **Add component**, the **Reusables** icon searches [React Native Reusables](https://github.com/founded-labs/react-native-reusables), an MIT-licensed registry of copy-paste components (37 pickable items on 2026-12-22). Picking one asks Nexus for four fresh React Native components adapted from its source and up to 3 dependencies. You preview and keep them like any added component. The result is an adaptation, not the upstream file.

- Picking an item fills the name and, when it is empty, the description. Text you typed is never replaced. A removable chip shows the choice, and the app sends only the name.
- A kept file starts with a one-line comment crediting the item and its docs page with `MIT License, Copyright (c) 2025 Founded Labs`. The full license is at https://github.com/founded-labs/react-native-reusables/blob/main/LICENSE.
- No flag, account or token. The Mac fetches from `raw.githubusercontent.com` at run time and caches under `~/.swipe/reusables/` (`SWIPE_REUSABLES_CACHE_DIR` overrides the folder). The cache refreshes after 24 hours, and the older copy is used when GitHub cannot be reached.

Checked on the iOS simulator on 2026-12-23, not on a phone. Steps and limits: [Start from a React Native Reusables component](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#start-from-a-react-native-reusables-component).

## Luce in Add component

In **Add component**, the **Luce** icon searches [Luce](https://luceui.dev), a set of MIT-licensed animated components for AI-app states (8 components on 2026-12-22). Picking one asks Nexus for four fresh React Native components adapted from its prompt and motion guidance. You preview and keep them like any added component. The result is an adaptation built with React Native's built-in `Animated`, not the Skia original; Reanimated and Skia are not used. To get the real component, run `npx expo install @luce-ui/<slug>`.

- Picking a component fills the name and, when it is empty, the description. Text you typed is never replaced. A removable `Luce: <name> — @luce-ui/<slug>` chip shows the choice, and the app sends only the slug.
- A kept file starts with a one-line MIT header comment crediting the component (`MIT License, Copyright (c) 2026 Arcangelo Fiore`).
- No flag, account or token. The Mac fetches from `luceui.dev` at run time and caches under `~/.swipe/luce/` (`SWIPE_LUCE_CACHE_DIR` overrides the folder). The cache refreshes after 24 hours, and the older copy is used when luceui.dev cannot be reached.

Checked on the iOS simulator on 2026-12-23, not on a phone. Steps and limits: [Start from a Luce component](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#start-from-a-luce-component).

## Optional props

| Prop | What it enables |
| --- | --- |
| `pickImage` | Photo and camera references |
| `voice` | Spoken requests (needs `expo-audio`, `expo-file-system` and `whisper-cli` on the Mac) |
| `applyTheme` | Live preview of app-wide themes |
| `onDevice` | Set to `false` to turn off on-device request suggestions and transcript cleanup |
| `serverUrl` | Point at a Swipe server on a non-default address |

Copy the implementations from the [example app](https://github.com/airowe/swipe/tree/main/example/src).

## Before you ship

The Babel plugin is a no-op in production (`api.env('production')`). Guard it in `babel.config.js` too, render `SwipeProvider` only when `__DEV__` is true (`init` uses `const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;`), and keep `expo-swipe` in `devDependencies`. The full guard is in the [guide](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#before-you-ship).

## License

MIT
