<p align="center"><img src="docs/assets/swipe-icon-1024.png" width="96" height="96" alt="Swipe icon"></p>

# Swipe

[![npm version](https://img.shields.io/npm/v/expo-swipe.svg)](https://www.npmjs.com/package/expo-swipe)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Expo SDK 58](https://img.shields.io/badge/Expo%20SDK-58-000020.svg)](https://expo.dev)
[![React Native 0.80+](https://img.shields.io/badge/React%20Native-0.80%2B-61dafb.svg)](https://reactnative.dev)

Tap any component in your running Expo or React Native app, say what's wrong, and swipe through four live redesigns without losing your place. Keep one and it lands in your code as a clean diff.

To use Swipe in your own Expo or React Native app, see [Using Swipe in your own Expo or React Native app](docs/USING-IN-YOUR-APP.md). To hand a build to a designer and collect their keeps in a pull request, see [Handing a build to a designer with Swipe](docs/HANDOFF.md).

![Swipe showing a live version of the product card with the compact swipe bar, quantity 2 and the gift note visible](docs/demo-checks/04-playful-and-compact.png)

More screenshots from each build stage are in [`docs/`](docs).

## What it does

- **Four live versions.** Select a component, describe the change (typed, voice, photo or camera reference, a link, or a Figma frame link), and four redesigns stream in. Swipe the strip to compare them and **Keep** one: it is written to your source file as a clean diff and Metro hot-reloads while the app keeps its state.
- **Direct manipulation and Style.** Eight resize handles, drag-to-reorder static children, delete with ghost preview and undo, and a Style strip for fill, text, border, corner radius and shadow with live preview and Keep.
- **Design tokens.** Swipe discovers the app's tokens (W3C Design Tokens 2025.10 JSON or a conventional theme module), uses token expressions in versions and Style edits, and reports `N of M values from your theme` on Keep.
- **Figma links.** Paste a Figma frame link in Ask → link to use that frame as the reference image and send a bounded summary of its exact values to the model.
- **Mobbin inspiration (optional).** Start the server with `--mobbin`, search Mobbin from Ask, Add component or New screen (**Inspiration**) and attach one real app screen as the reference image for layout and interaction patterns.
- **Add a component and New screen.** With a component selected, **Scope → Add component** generates a new self-contained component, previews it live as the last child of the selected component, and **Keep** writes the new file and the parent together (both or neither, `409` if either changed). In Expo Router apps, **Scope → Whole app → New screen** generates a new route screen from a slug and a description, previews it full-screen inside Swipe, and **Keep** writes `app/<route>.tsx` (or `src/app/<route>.tsx`), adds a `<Link>` to it on the home screen when it can (or says why not), and offers **Open /<route>**. In React Navigation apps whose root layout renders one navigator, **Keep** writes `src/screens/<Name>Screen.tsx` and registers it after the navigator's last `<X.Screen>` (or says why not); other apps get a clear unsupported message. Both panels take an optional reference image: **Photo** (when the app passes `pickImage`), **Link** (a screenshot of a URL, or a Figma frame) and, with `--mobbin`, **Inspiration**. See [Add a component](docs/USING-IN-YOUR-APP.md#add-a-component) and [New screen](docs/USING-IN-YOUR-APP.md#new-screen-expo-router).
- **Open UI in Add component.** In **Add component**, the **Open UI** icon searches the [Open UI](https://github.com/21ar/open-ui) library of SwiftUI interaction snippets from real apps. Picking one asks Nexus for a fresh React Native component built from that snippet's guide, Swift source and image, and you preview and keep it like any added component. No flag, account or token; the Mac fetches the snippet from GitHub at run time and caches it under `~/.swipe/openui/`. In **Ask**, the same **Open UI** icon attaches a snippet as a reference for redesigning the selected component; New screen has the same **Open UI** icon and uses the snippet as inspiration for the whole screen. See [Open UI in Add component](#open-ui-in-add-component).
- **React Native Reusables in Add component.** In **Add component**, the **Reusables** icon searches [React Native Reusables](https://github.com/founded-labs/react-native-reusables), an MIT-licensed registry of copy-paste React Native components. Picking one asks Nexus for a fresh React Native component adapted from its source and up to 3 dependencies, and you preview and keep it like any added component. No flag, account or token; the Mac fetches from GitHub at run time and caches it under `~/.swipe/reusables/`. See [React Native Reusables in Add component](#react-native-reusables-in-add-component).
- **Luce in Add component.** In **Add component**, the **Luce** icon searches [Luce](https://luceui.dev), eight MIT-licensed animated components for AI-app states from luceui.dev. Picking one asks Nexus for a fresh React Native component adapted from its prompt and motion guidance, and you preview and keep it like any added component. There is no flag, account or token: the Mac fetches from luceui.dev at run time and caches under `~/.swipe/luce/`. See [Luce in Add component](#luce-in-add-component).
- **Movable pill menu.** Drag to dock at the bottom or top, collapse to an edge bubble, hide behind a slim edge tab; every state is also available from **More** with accessible labels.
- **Expo and bare React Native.** The main `expo-swipe` entry has no Expo dependency; the `expo-swipe/expo` entry adds optional on-device request chips and transcript cleanup.
- **Pull request mode (hand-off).** `--lan --pr` records every Keep as one commit on a session branch and one pull request for the developer to review, while still keeping the change live in the app. See [docs/HANDOFF.md](docs/HANDOFF.md).
- **New app from a prompt.** `npx expo-swipe new my-app --prompt "..."` scaffolds an Expo Router app with Swipe already set up, installs it, and generates the first screens, checked before they are written. See [Create a new app from scratch](#create-a-new-app-from-scratch).
- **Works on simulator and phone.** Local server on your Mac, Expo Go or a development build on the iPhone simulator, and LAN mode with a token for a real iPhone on the same Wi-Fi.

## Documentation

- [Using Swipe in your own Expo or React Native app](docs/USING-IN-YOUR-APP.md) — one-command setup with `init` and `doctor`, creating a new app with `new`, install, Babel config, `SwipeProvider`, CLI flags, bare React Native, design tokens, Figma links, Mobbin inspiration, pull request mode, shipping guard.
- [Handing a build to a designer with Swipe](docs/HANDOFF.md) — development builds, internal distribution, `--lan --pr`, what the designer and developer do, limits.
- [PHONE-TESTS.md](PHONE-TESTS.md) — ordered manual test script for the simulator and a real iPhone.
- [CHANGELOG.md](CHANGELOG.md) — release history for `expo-swipe`.
- [SECURITY.md](SECURITY.md) — threat model, what is protected and what is not, and how to report a problem.
- [GitHub releases](https://github.com/airowe/swipe/releases) and [npm](https://www.npmjs.com/package/expo-swipe).

**Releases:** `expo-swipe` 0.11.2 clears the outline and its label when you keep a Delete. 0.11.1 fixes Swipe on Android: the outline sits on the selected component, the keyboard no longer covers the menu, and sliders follow the finger for the whole drag. 0.11.0 is a security and reliability release. Web pages can no longer reach the server on your Mac in the default mode, a paired phone can no longer read `.env` or edit config files such as `metro.config.js`, and remote mode blocks more of Metro's developer routes. Delete removes only the usage you tapped. Swipe's controls work with VoiceOver, TalkBack and large text, and there are many fixes to Ask, Style, `init` and `doctor`. 0.10.0 adds Open UI references to New screen and Ask: pick a snippet to inspire a whole generated screen or the redesign of the selected component, with the snippet's image used only when you have not attached your own. A version whose reply fails the checks is now asked for once more with the exact reason, and Theme and Navigation log dropped candidates like the other flows. 0.9.0 adds icon-first panels that leave more of the app visible: Add component and New screen use a one-line header with a close icon, icon buttons for Open UI, Reusables and Luce, placement chips and an Options toggle for Props and File; Ask, App and the kept card use shorter status lines and icon actions. 0.9.0 also adds placement and props in Add component, reference images in Add component and New screen, per-component Ask memory, New screen for React Navigation apps, and compact Open UI pieces. 0.8.0 makes Fireworks Nexus optional: Swipe works with a plain Claude Code login or your own API key, `--model` picks the model, and `--model apple` tries Apple's on-device model (experimental). A rejected key or login is now reported at once. 0.7.0 adds the prototype loop: `npx expo-swipe new` creates an Expo Router app with Swipe wired and generates its first screens from a prompt; **Add component** inserts a new component into the selected component from a description or from an Open UI, React Native Reusables or Luce reference; **New screen** generates an Expo Router screen, links it from the home screen on Keep and offers an Open button; and Mobbin inspiration is available in Ask with `--mobbin`. It also fixes design tokens for theme modules with a default export, the new-app scaffold's `react-dom` and `react-native-web` pins, headers and safe areas in generated apps, and multi-file reply parsing. 0.6.2 trusts `CF-Connecting-IP` for the failed-login lockout only from the local tunnel in remote mode, makes `doctor` resolve Babel presets, read configs by syntax, check the installed version and confirm Metro is answering, and tightens the export contract, symlink writes, `init` refusal message and pack/release checks. 0.6.1 makes kept versions keep the file's module contract (export kind, other exports, whole-file syntax) and writes kept files atomically. 0.6.0 adds the `init` and `doctor` setup commands. 0.5.1 added two remote-mode security fixes to 0.5.0 (one-link hand-off, Metro through the tunnel, persistent pairing, multiple devices); if you use `--remote`, do not stay on 0.5.0.

## Install

Run these commands from your app folder (the folder that contains your `package.json`, and the folder you pass to `--root` and the Babel plugin's `root`).

In your own Expo SDK 58 or bare React Native app:

```sh
npm install --save-dev expo-swipe
```

Expo apps that want on-device request chips and transcript cleanup also run `npx expo install expo-ai` from the app folder and import `SwipeProvider` from `expo-swipe/expo`. Bare React Native apps import `SwipeProvider` from `expo-swipe`, use `module:@react-native/babel-preset` in `babel.config.js`, and install no Expo packages.

Then set up the app with the CLI and check it, still from your app folder:

```sh
npx expo-swipe init            # dry run: prints unified diffs for Babel config and SwipeProvider
npx expo-swipe init --write    # applies safe edits, then runs doctor
npx expo-swipe doctor          # read-only check with one-line fixes (--lan, --remote, --pr)
npx expo-swipe                 # start the server from your app folder
```

If Metro was already running, restart it with a clean cache after `init --write`: `npx expo start --clear`.

The quick setup above and the manual steps in [Using Swipe in your own Expo or React Native app](docs/USING-IN-YOUR-APP.md) are alternatives: pick one, not both. `init` creates or edits the Babel config and wraps your root component in `<SwipeProvider>` behind `__DEV__`, using `expo-swipe/expo` only when `expo-ai` is installed (otherwise the main `expo-swipe` entry). `--lan` adds the Metro `/swipe-token` route and `.swipe-token` in `.gitignore`; `--remote` adds the URL scheme and `.swipe-token` in `.gitignore`, and prints the `expo-dev-client`/`cloudflared` install commands; `--pr` prints the `gh` auth command when needed. It never installs packages or touches native folders, leaves shapes it cannot parse safely to you, and is idempotent. `init --write` refuses to overwrite an existing target file that is untracked or has uncommitted changes in git: it names the files, writes nothing and exits 1, so your edits are not lost. Commit those files first, or pass `--force` to overwrite them anyway. `doctor` checks the package, Babel plugin, `SwipeProvider` guard, git repository, `claude` and Nexus, plus the mode-specific pieces for `--lan`, `--remote` and `--pr`, and prints fixes. The server prints the same one-line fix at startup when a required piece for a mode is missing. The manual steps, CLI flags and bare React Native setup are in [Using Swipe in your own Expo or React Native app](docs/USING-IN-YOUR-APP.md). `expo-swipe` contains the in-app client, the Babel plugin and the server; the example app in this repo imports it by name.

Pull request mode ships from `expo-swipe` 0.3.0, the one-link remote hand-off from 0.5.0, and `init` and `doctor` from 0.6.0; use 0.5.1 or later for remote mode.

## Create a new app from scratch

To start a new app with Swipe already set up, run this from the folder that should contain the new app:

```sh
npx expo-swipe new my-app --prompt "a habit tracker with today and stats screens"
```

`new` creates `my-app` as a minimal Expo SDK 58 Expo Router app: `package.json` (with `expo-swipe` as a dev dependency), `app.json`, `babel.config.js` with the Swipe Babel plugin, `tsconfig.json`, `.gitignore`, `app/_layout.tsx` with `SwipeProvider` behind `__DEV__` inside a `SafeAreaProvider` and the Stack header hidden, a placeholder `app/index.tsx` and a `src/theme.ts` theme module. It runs `npm install` in the new folder by default and commits the scaffold to a new git repository (`chore: scaffold my-app`).

With `--prompt`, `new` then sends your description to the model in a `claude` call (so `claude` must be set up as in [Requirements](#requirements); each call can take a few minutes and gives up after five) and asks for the first screens, theme and components. The reply is checked before anything is written: it may only create or change `app/index.tsx`, other `app/<route>.tsx` routes one level deep and files under `src/`; the scaffold's config files and `app/_layout.tsx` cannot be changed; every route must default-export a component; at least one file under `src/components/` must be included; imports must be `react`, `react-native`, packages in `package.json` other than the web-only `react-dom` and `react-native-web`, or relative paths to the generated files or the scaffold's `src/theme.ts`; and every file must parse and compile (at most 12 files and 256 KB). Files that pass are written together, with any earlier write undone if a later one fails, and committed (`feat: generate initial app`). If the reply fails a check, `new` prints the reason and asks once more, with the reason and the returned file paths in the prompt. If that reply fails too, nothing from either is written, `new` prints the file and the last reason and exits 1, and the scaffold stays in place and runnable. A failed or timed-out `claude` call is not retried. Without `--prompt` you get the scaffold with its placeholder screen.

| Flag | What it does |
| --- | --- |
| `--prompt <text>` | Generate the first screens, theme and components after scaffolding |
| `--model <name>` | Model used for `--prompt` (env `SWIPE_MODEL`; same default as the server). `apple` is refused, because its context is too small |
| `--no-install` | Skip `npm install`; it is added to the printed next steps |
| `--dry-run` | Print the files and commands `new` would write and run; writes nothing, runs nothing and does not call the model |
| `--force` | Write the scaffold files into a folder that is not empty; other files in it are kept. Without it, `new` refuses a non-empty folder |

When it finishes, `new` prints what it ran and the next steps:

```sh
cd my-app
npx expo start --ios
npx expo-swipe        # in a second terminal, from my-app
```

The app name is the folder name and must start with a letter. If the new folder is inside an existing git repository, `new` does not commit; commit the files yourself. If `npm install` fails, `new` exits 1 with the command to retry, leaves the scaffold in place and does not send the prompt. `new` does not start Metro or a simulator.

The new app needs no `init`: Swipe is already wired, so the in-app flows work as soon as the server and the app are running, including **Add component** and, because the scaffold is an Expo Router app, **New screen**.

## Requirements

Required:

- macOS with Xcode and an iOS simulator (built and tested on an iPhone 18 Pro simulator, iOS 27.2)
- Node.js 22 or newer and npm (tested with Node 26.0.0, npm 11.12.1)
- git, with your app in a git repository (so every kept change is a reviewable diff; `init --write` also checks the git status of the files it edits)
- [Claude Code](https://code.claude.com/docs/en/setup) CLI (`claude` on your `PATH`): install with `curl -fsSL https://claude.ai/install.sh | bash` (see https://code.claude.com/docs/en/setup), then run `claude` once to sign in. An API key or a local model works too: see [Choose a model](docs/USING-IN-YOUR-APP.md#choose-a-model)
- An Expo SDK 58 app (React 19, React Native 0.80 or newer) running in Expo Go or a development build on the simulator, or a bare React Native app built with Xcode (tested with React Native 0.89.1, new architecture). Expo Go on the iOS simulator is installed by Expo CLI the first time.

Needed only for the features that use them:

- Google Chrome at `/Applications/Google Chrome.app` (or set `SWIPE_CHROME_PATH`) for link screenshots
- `whisper-cli` (whisper.cpp, e.g. `brew install whisper-cpp`) and a Whisper model in `~/.cache/hyperframes/whisper/models` (`ggml-small.en.bin`, or `ggml-medium.en.bin` as fallback) for voice input
- [GitHub CLI](https://cli.github.com) (`gh` on your `PATH`) signed in, for pull request mode (`--pr`)
- `cloudflared` (`brew install cloudflared`) for remote mode (`--remote`), which exposes the Swipe server and a credential-protected Metro proxy through two Cloudflare quick tunnels and prints one hand-off link
- `FIGMA_TOKEN` (or `--figma-token-file`) for Figma frame links
- A [Mobbin](https://mobbin.com) account on a Pro, Team or Enterprise plan for Mobbin inspiration (no extra package to install; connect with `npx expo-swipe mobbin login`)
- Network access from the Mac to `raw.githubusercontent.com` for [Open UI in Add component](#open-ui-in-add-component) (no account or token; downloads are cached under `~/.swipe/openui/`)
- Network access from the Mac to `raw.githubusercontent.com` for [React Native Reusables in Add component](#react-native-reusables-in-add-component) (no account or token; downloads are cached under `~/.swipe/reusables/`)
- Network access from the Mac to `luceui.dev` for [Luce in Add component](#luce-in-add-component) (no account or token; downloads are cached under `~/.swipe/luce/`)
- An iPhone on the same Wi-Fi as the Mac with Expo Go for SDK 58, for LAN mode on a real phone
- [Bun](https://bun.sh) 1.4.2 or newer, for the test suite only

## Setup from a fresh clone

1. Clone the repo and install dependencies. `npm install` also builds the Babel plugin and the Swipe server:

   ```sh
   git clone https://github.com/airowe/swipe.git
   cd swipe
   npm install
   ```

2. Run `claude` once and sign in. To use Fireworks Nexus instead, connect it: `nexus login` signs in to Fireworks once per machine; `nexus claude on` routes the `claude` CLI through Fireworks. Check it:

   ```sh
   nexus login
   nexus claude on
   nexus claude status
   ```

   `nexus claude status` should report `Connection: on`, `Provider: Fireworks` and `Model: auto`.

3. Start the Swipe server in one terminal. It listens on `127.0.0.1:4318` only and warms eight model workers:

   ```sh
   npm run server
   ```

   Wait for the line ending in `ready (8 workers)`. Warming takes roughly 5–13 seconds.

4. Start the example app in a second terminal. This opens the Swipe Shop in Expo Go on the iOS simulator:

   ```sh
   cd example
   npx expo start --ios
   ```

5. In the app:
   1. Add a product (tap `+`), set the quantity to 2 and type a gift note.
   2. Tap the round Swipe button (bottom right, label `Turn on Swipe`), then tap the plain product card. It highlights and shows `ProductCard` and `src/components/ProductCard.tsx`.
   3. A dark floating pill sits above the tab bar with a four-icon toolbar — **Ask**, **Style**, **Scope**, **More**. Drag its grab bar or the background between buttons to dock it at the top or back at the bottom; swipe it sideways or use **More** to collapse, hide or move it. Tap **Ask** to open the composer: an icon bar with keyboard, microphone, photo, camera and link inputs, a text box with the send arrow inside it, and one row of suggestion chips above it while the box is empty (when the on-device model provides them). Keyboard is selected by default and opens the system keyboard. Microphone records and transcribes with `whisper-cli` on the Mac and puts the text in the box. Photo opens the photo chooser and Camera takes a photo; the chosen image shows as a thumbnail inside the text box and a two-way switch offers **Use as reference** (the default: downscaled on the phone, overlaid or asked about by shape, **Match this**) or **Add to component** (versions place the photo in the component and Keep copies the file into `assets/` and writes `require('../../assets/...')` into the component). Link takes a pasted URL; the Mac screenshots it with Chrome headless and attaches it as the reference image. Private and local addresses are refused. The agent replies with a one-line plan and four versions.
   4. Versions appear as they finish; the pill collapses to its toolbar above a fixed-height strip. Swipe left or right anywhere on the strip, or tap the arrows, to move between them; the strip shows `2 of 4 · <version name>` and the time to the first version. Tap **Ask** again to send follow-up messages — for example `like 2 but darker` refers to the second version shown. Quantity and note stay put. If the request is truly unclear the agent asks one question in the chat instead of drawing versions.
   5. Tap **Keep**. The file changes on disk, the app shows **Kept** with **View diff** (the diff opens on demand and the server terminal prints it), and the app still shows quantity 2 and the note. **Discard** restores the original and leaves the file untouched.

### On a phone (LAN mode)

The server stays on `127.0.0.1` by default. The server does not need a token in this mode, but it answers `403` to requests from web pages, unless the page itself is served from `localhost`. To use Swipe from a real phone on the same Wi-Fi, start it in opt-in LAN mode instead of `npm run server`:

```sh
npm run server:phone
```

LAN mode listens on `0.0.0.0:4318`, creates a new random token at every start, writes it to `.swipe-token` (gitignored, readable only by your user account) and prints the Mac's LAN address. Every request — health, redesign, polling and Keep — must send that token or the server answers 401. Metro serves that token to any device on the same network at `/swipe-token`, so the token keeps stray devices out of the server but is not a secret from your LAN: use LAN mode only on a Wi-Fi network you trust.

Start Metro in LAN mode in a second terminal:

```sh
cd example
npx expo start --lan
```

Open the project in Expo Go on the phone by scanning the QR code. The app works out the Mac's address from the Metro bundle URL it loaded from (`http://<mac-ip>:4318`) and reads the token from Metro's `/swipe-token` route (served from `.swipe-token` by `example/metro.config.js`), so nothing is hardcoded. On a simulator it falls back to `127.0.0.1:4318` when the LAN address is not reachable. If the phone cannot reach the server, the panel says so and suggests `npx expo-swipe --lan` on the same Wi-Fi, which is the command for an installed app; in this repository, use `npm run server:phone`. Restarting the server changes the token, and the app fetches the current token from Metro on every request, so no reload is needed after restarting it.

Run the checks at any time:

```sh
npm test          # Bun unit and integration tests
npm run typecheck # TypeScript across all workspaces, their specs and scripts/
```

## How it works

The publishable package is `expo-swipe`, built from `packages/swipe` (compiled client, Babel plugin, server and the `expo-swipe` CLI); the example app imports it by name. Three parts in one npm-workspaces repo, plus the example app:

- **`packages/swipe/babel`** — a development-only Babel plugin. It wraps each exported component (not hooks, other functions, or Expo Router `+api`, `+middleware` and `+html` files) with `__swipeWrap` and records its id, file path, export name, imported modules and a normalised hook signature (computed at build time, because Hermes does not keep function source).
- **`packages/swipe/client`** — the floating pill menu (Ask composer, Style property strip, Scope, More), custom View-drawn icons, tap overlay with a selection tag and instance outlines, direct resize/reorder/delete on the selected component, app-level Theme and Navigation mode, optional on-device transcript cleanup and request chips, reference-image overlay with opacity slider, fixed-height swipe strip and stable host component.
- **`packages/swipe/server`** — a local Node process that reads the source file, asks Nexus for four versions in parallel, validates and streams them, applies deterministic AST edits for Adjust mode, discovers design tokens (`tokens.ts`), fetches Figma frame references (`figma.ts`), Open UI snippets (`openUi.ts`), React Native Reusables items (`reusables.ts`) and Luce components (`luce.ts`), runs the app-level Theme and Navigation jobs and the insert-component and new-screen jobs, writes the kept files (single or multi-file), and in pull request mode records keeps on a session branch and pull request (`prMode.ts`).
- **`example/`** — the Swipe Shop demo app, with a theme file (`src/theme.ts`), a React Navigation root layout (`src/RootLayout.tsx`), a Shop and About screen, and the components used by the walkthroughs.

The flow:

1. **Tap to component.** `getInspectorDataForViewAtPoint` returns the tapped view. The client walks up React's internal fiber tree to the nearest Swipe host, which knows its file path, name and imports.
2. **Voice input (optional).** The microphone in **Ask** records 16 kHz mono 16-bit WAV with `expo-audio` and uploads it to `POST /transcribe` on the Mac server, which runs `whisper-cli -m <model> -f <file> -nt` (default `ggml-small.en.bin` in `~/.cache/hyperframes/whisper/models`, falling back to `ggml-medium.en.bin`) and returns the text, the transcription time and the model name. The transcript goes into the text box for editing and is not sent until you press **Send**. The server logs `[swipe] whisper: transcribe=<ms>ms model=<model> audio=<bytes>B`. Override the binary, models folder or model file with `SWIPE_WHISPER_CLI`, `SWIPE_WHISPER_MODELS_DIR` and `SWIPE_WHISPER_MODEL`. Silence markers such as `[BLANK_AUDIO]` and sound annotations such as `(wind blowing)` show "No speech detected" and leave the chat box empty.
3. **Link reference (optional).** A link from the **Link** icon in **Ask**, or any message containing a link (for example just `https://example.com`, or `make it look like https://example.com`), is handled by `POST /screenshot` on the Mac server. The server accepts only `http://` and `https://` URLs, refuses `localhost`, `.local` names and private or loopback addresses (both literal IPs and hostnames that resolve to them), and runs the installed Google Chrome with `--headless=new --window-size=1280,900 --screenshot=...` under a 15 s timeout. Chrome's traffic goes through a loopback proxy in the server that applies the same check to every request the page makes (redirects, frames, images, scripts) and connects only to the address it checked; if any request is refused, the screenshot fails with `blocked-address`. The PNG is returned as the reference image with its width and height, so it gets the same aspect-ratio check, overlay, opacity slider, **Hide overlay** toggle and **Match this** action as a photo. Figma frame links skip Chrome and are fetched through Figma's REST API with `FIGMA_TOKEN` (see [Figma links](#figma-links)); the server logs `[swipe] figma: file=<key> node=<id> image=<ms>ms nodes=<ms>ms bytes=<bytes> dims=<w>x<h> notes=<chars>`. The server logs `[swipe] screenshot: url=<host> time=<ms>ms bytes=<bytes> dims=<w>x<h>` for ordinary links. If the link is the whole message the screenshot is attached for you to edit a request or tap **Match this**; if there are words around the link they are sent as the request with the screenshot attached. Set `SWIPE_CHROME_PATH` to use another Chrome.
4. **Plan, then ask for four versions.** The server reads the file and sends a plan prompt plus four version prompts (Bold and high-contrast, Warm and editorial, Playful and compact, Minimal and premium) to warm `claude` workers in parallel. The plan call returns either a one-line plan or — only when the request is truly unclear — a single clarifying question instead of versions. Chat history and the numbered versions currently shown are included in the prompts, so a follow-up like "like 2 but darker" builds on that version's code. An attached image is sent to Nexus as a base64 image block with the plan call and all four version calls. The phone downscales the image to at most 1280 px on its longest side and compresses it as JPEG (quality 0.7 down to 0.3) until it is under 1.5 MB; the server rejects images over 4 MB decoded or of an unsupported type.
5. **Check each version.** Before a version is offered it must parse as a whole file, compile, import only modules the original file already imports (plus `react`, `react-native` and the app's design-token module), keep the original export kind and name of the component, keep every other export of the file, and keep the same hook signature. A reply that fails a check is asked for once more, with the reason it failed; if the second reply fails too, that version is dropped. The app also test-renders each version offscreen and drops any that throw, without showing the red error screen.
6. **Stream and swap.** Versions are streamed over long-poll as they finish. The app evaluates the compiled code in memory and swaps it into a stable host component keyed by the hook signature, so React state survives when the hooks match. State is kept across all four versions in the demo. The fixed-height strip shows the position and version name (`2 of 4 · <version name>`), the time to the first version, and Keep; swiping anywhere on the strip moves between versions. While versions are showing, the pill collapses to its toolbar above the strip and the selection highlight is hidden, and if the strip would cover the selected component the Swipe package scrolls its nearest scroll view to bring it into view.
7. **Keep or Discard.** Keep asks the server to write the chosen version's raw TSX to the original file, but only if the file is unchanged since the versions were made. The server returns `git diff` for the file, prints it, and the app shows **Kept** with a **View diff** control that opens the diff on demand. Metro hot-reloads the file and the app keeps its state. Discard only restores the original in memory.

8. **Direct manipulation and Style (optional).** Selecting a component loads an adjust model (`POST /adjust/inspect`): the literal colors in its `StyleSheet.create` styles (`backgroundColor`, `color`, `borderColor`), the root style's padding, gap, corner radius, width, height and border width, whether it has a `boxShadow`, and its static JSX children. Directly on the selection: eight resize handles (corners and edges) change the component's width and height; pressing and dragging a part of the component reorders the static children with an insertion line; the bin on the selection tag previews deleting the tapped usage from its parent file (a ghost over every instance that usage draws, then undo or keep — keep removes the usage via `POST /delete`, or replaces it with `null` where JSX cannot simply be left out, such as a list callback, so a component rendered in a list disappears for every item; other usages stay). Other instances of the same component get dashed outlines and the tag shows the count (`ProductCard x3`). Each change is sent to `POST /adjust/preview`, which applies the same deterministic AST edit as Keep, runs the version checks (parses, compiles, same hook signature) and returns compiled code that the app swaps in for a live preview. The **Style** tool is a property strip — fill colour, text colour, border (width and colour), corner radius, shadow (`boxShadow`) — with a single row of controls; colour swatches sit in one row and the wheel and brightness slider open on demand and close on release. A slim undo / discard / keep row appears in the pill once something has changed. **Keep** (`POST /adjust/keep`) writes the change with the deterministic AST edit when the value is a literal; non-literal values (for example `colors.brand`) go to Nexus in one request listing the exact values, validated with the same checks. Undo/reset and switching to **Ask** restore the original component. Reordering children rendered from data (`.map()`) is not supported.
9. **App-level mode: Theme and Navigation.** The pill's **Scope** tool shows `All N` and a **Whole app** button that opens the app-wide actions **Theme**, **Navigation** and **New screen** (New screen is described in the [guide](docs/USING-IN-YOUR-APP.md#new-screen-expo-router)). `POST /app/inspect` finds the app's theme/colors file (a source file whose name matches theme/colors/palette and contains color literals and exports) and its root layout file (`_layout`, `RootLayout` or `App` that exports a component). **Theme** asks Nexus Auto for four themes in parallel (`POST /app/theme`); each reply must keep the same exports and type declarations, the same object keys, no package imports and color string literals, and is applied live app-wide through the host's `applyTheme` callback (the demo's `useTheme` runtime). **Navigation** asks for four root layout alternatives in parallel (`POST /app/navigation`) using only modules already imported by the current layout file plus `react`/`react-native` and packages installed in the app's `package.json`; hook signatures need not match, and the layout is swapped and remounted on each version change, so screen state resets when the navigator changes. The same fixed strip shows `2 of 4 · <direction>` with Keep and Discard, and swiping the strip moves between alternatives. **Keep** (`POST /keep`) writes the chosen candidate's files: one file for Theme (`src/theme.ts`) and Navigation (`src/RootLayout.tsx`) in the demo, or several files when a reply marks extra files with `// file: <relative path>`. Multi-file keep is all-or-nothing: every target file must be unchanged since the versions were made (409 otherwise), each file is written to a temp file and renamed into place with rollback on failure, and the returned `git diff` is one combined diff across the files (new files included).

10. **On-device model (optional).** On an Apple Intelligence device running iOS 26 or later with the system model available — in Expo Go 58.0.9, which ships Expo's experimental `expo-ai` module, or in a development build with `expo-ai` linked — two small jobs run locally: voice transcripts are cleaned into a clearer request and swapped into the text box, and three short request chips are suggested for the selected component. Both are behind one capability check and fall back to today's behaviour when the module or model is unavailable; `<SwipeProvider onDevice={false}>` turns them off — see [On-device models (optional)](#on-device-models-optional).

The example app also has a `Stage 1 checks` button that re-runs the tap-to-source check for five components. It is hidden by default; start Metro with `EXPO_PUBLIC_STAGE1_CHECKS=1 npx expo start --ios` to show it.

## Model settings

Swipe runs `claude` with no tools. The model is `auto` when Nexus is connected and `haiku` otherwise, unless you pass `--model`:

```
claude -p --model <model> --tools "" --strict-mcp-config --no-session-persistence \
  --no-chrome --disable-slash-commands --input-format stream-json --output-format stream-json --verbose
```

Workers are persistent `stream-json` processes that are retired after each turn and replaced by warm spares. Model logging was added late, after stages 2–4, so this only covers requests logged since then: every redesign call in the 20-request benchmark (80 calls), the 5-request pool comparison (40 calls) and the later fresh-clone and demo runs was answered by `deepseek-v4p1-flash-1214-ultrafast`. Auto can choose other models too: in the fresh-clone check, two of the eight warmup calls were answered by `glm-5p3-flash`, while the four redesign calls were still `deepseek-v4p1-flash-1214-ultrafast`.

## Pill menu

Selecting a component opens a dark floating pill docked just above the host app's tab bar (92 pt from the bottom; when the keyboard is up it sits on the keyboard). One row of four icon tools — **Ask**, **Style**, **Scope**, **More** — sits inside the pill with the active tool highlighted, and whatever the tool needs opens next to the toolbar inside the same pill: upward when docked at the bottom, downward when docked at the top. The component name lives on a tag attached to the selection outline (with the instance count and a bin icon). Icons are drawn with React Native views in `packages/swipe/client/src/Icon.tsx`: no icon package, no native module, works in Expo Go and does not add a dependency to host apps. Every icon button has its word as `accessibilityLabel` and a 44 pt touch target.

**Move, dock, collapse and hide.**

- **Reposition and dock.** A short grab bar sits at the pill's top edge, and dragging the pill's background between buttons also moves it. The pill follows the finger and, on release, snaps to the nearest dock using release position and velocity: **bottom** (today's position, above the tab bar or bottom safe area, and on the keyboard when it is up) or **top** (just below the status bar, inside the safe area; the keyboard does not move it). When docked at the top, panels open downward below the toolbar and the version strip sits with the pill at the top.
- **Collapse to a bubble.** Swiping the pill horizontally toward either side edge, or tapping **More → Collapse menu**, collapses it to a 44 pt round orange bubble with the Swipe mark, at that edge and at the height the pill was at. Tapping the bubble expands the pill at its last dock. The bubble can be dragged anywhere and snaps to the nearest left or right edge on release, keeping its vertical position inside the safe area. The floating Swipe on/off button is merged into this bubble: with Swipe on and nothing selected the bubble is the one floating control (tap it to turn Swipe off; drag it to move it, flick it to hide it), and with Swipe off the same round button turns it on.
- **Hide behind an edge tab.** Flicking the bubble off a side edge, swiping the pill far or fast toward an edge, or tapping **More → Hide menu** tucks the menu away behind a slim 44 pt tab on that edge at the same height. Tapping or swiping the tab inward brings back the bubble or pill it was hidden from. While hidden, the selection outline and tag are hidden too and the overlay lets touches through; Swipe stays on. The pill's panels, strip and direct-manipulation handles are hidden with it.
- **More entries.** **More** has icon buttons with labels for **Move to top**, **Move to bottom**, **Collapse menu**, **Hide menu** and **Turn off Swipe**, so every state is reachable without a gesture. The labels `Move Swipe menu`, `Expand Swipe menu`, `Turn off Swipe` and `Show Swipe menu` belong to the grab handle, the bubble with a component selected, the bubble with nothing selected, and the edge tab; each has a 44 pt target.
- **Remembered for the session.** Dock, collapsed/hidden state, bubble side and height live in a module-level store (`packages/swipe/client/src/menuState.ts`), so they survive Fast Refresh and selection changes for the rest of the app session; no new dependency.
- **Selection visibility.** When the dock moves, a panel opens or the keyboard appears, Swipe does not switch docks on its own; the scroll-into-view logic uses the pill's current dock and measured height (and the keyboard at the bottom dock) so the selected component scrolls clear when the nearest scroll view can move it.

**Gesture priority.** A touch that starts on a control (tool button, slider, text box, strip, action button) or on the version strip belongs to that control and the pill drag never claims it. The drag layer sits behind the controls on the pill's background, and the grab handle has its own responder. On the handle or background, the drag claims the touch after 8 pt of movement and locks its axis from the first movement past the slop: horizontal wins when |dx| > |dy|, vertical otherwise, for the rest of the gesture. Horizontal release beyond 48 pt or 0.15 pt/ms collapses; a long swipe (45% of the width) or a fast flick (0.5 pt/ms) hides; otherwise the pill springs back. Vertical release snaps to the nearest dock projected 120 ms ahead by velocity. A bubble flick hides from 0.3 pt/ms; otherwise it snaps to the nearest edge. The rule lives in `arbitratePillGesture`, `resolveHorizontalSwipe`, `resolveDock` and `resolveBubbleRelease` and is unit-tested in `menuState.spec.ts`. Animations are short springs that collapse to instant jumps when the system Reduce Motion setting is on.

Measured pill heights on the iPhone 18 Pro simulator (402×874 pt, percentages of screen height):

| State | Height | % of screen |
| --- | --- | --- |
| Collapsed (toolbar only) | 60 pt | 6.9% |
| Ask with suggestion chips (keyboard up) | 198 pt | 22.7% |
| Ask with typed text | 162 pt | 18.5% |
| Ask with a photo in Add to component mode | 208 pt | 23.8% |
| Style, fill closed | 162 pt | 18.5% |
| Style, border with action row | 252 pt | 28.8% |
| Style, shadow | 212 pt | 24.3% |
| Style, colour wheel open | 256 pt | 29.3% |
| Resize / reorder / delete / Scope with action row | 112 pt | 12.8% |
| Versions showing | toolbar 60 pt above the 110 pt strip | 6.9% + 12.6% |

Tapping a tool opens it and tapping it again closes it; dragging the pill's handle or background moves it between docks; live changes are kept. The heights above are for the bottom dock; the top dock adds the same rows below the toolbar.

## Pull request mode

For handing a build to a designer: `npx expo-swipe --lan --pr` (or `SWIPE_PR=1`) records every **Keep** as one commit on a session branch `swipe/<date>-<short id>` and collects the session in one pull request against the branch you had checked out, while still writing the change into your working folder so it stays live. Your branch, index and unrelated uncommitted edits are untouched; if a file already had uncommitted edits the commit is skipped and reported. Preflight checks the git repository, remote, branch and `gh` sign-in at start. Add `--remote` (or `SWIPE_REMOTE=1`) with Metro running to reach the app from outside your Wi-Fi: Swipe tunnels the server and a credential-protected Metro proxy through two `cloudflared` quick tunnels and prints one link and QR code that opens the development build at the tunnelled bundle and pairs it in the same step. Pairing survives reloads for 24 hours, several devices can pair in one session (press `p` for a new link, `1`–`9` or `r` to revoke), and `--pr` records which device a keep came from. See [docs/HANDOFF.md](docs/HANDOFF.md) for the full hand-off guide (including **From anywhere**) and [SECURITY.md](SECURITY.md) for the threat model and hardening.

## Design tokens

Swipe looks for the app's design tokens so generated versions and Style edits use them instead of hard-coded values. No configuration is needed; a project with no tokens behaves exactly as before.

- **Discovery order:** `--tokens <path>` on the CLI (or `SWIPE_TOKENS` env var) wins; then a W3C Design Tokens file (`*.tokens.json` or `tokens.json`, following the [Design Tokens Format Module 2025.10](https://www.designtokens.org/TR/2025.10/format/) and [Color module](https://www.designtokens.org/TR/2025.10/color/): `$value`/`$type` groups, srgb color objects with `hex` fallback, `dimension` px/rem, `fontFamily`, `fontWeight`, `shadow`, `typography`, `{alias}` references); then a theme module in a conventional location (`theme.ts|js`, `tokens.ts|js`, `colors.ts`, `colours.ts`, `palette.ts`, `constants/theme.ts`, `constants/Colors.ts` and similar, parsed with the Babel parser and never executed).
- **What is read:** named colours, spacing, radii, font families/sizes/weights and shadows, each with its value, the expression a component would write (for example `theme.colors.accent` or `tokens.spacing.lg.$value.value`) and the import it needs. Light/dark variants are kept as pairs. The model is capped at 120 tokens. Values that are not static (computed calls, imports, spreads, unresolved aliases) are skipped and counted, and so is a W3C value the JSON does not hold in a form a style accepts (a `rem` dimension, a transparent or hex-less color object, a shadow object); nothing is executed or guessed.
- **Generation:** the plan and version prompts get the token block as labelled data inside `<<<DESIGN_TOKENS … DESIGN_TOKENS>>>` with the rule to use a token when a value matches or is close, and a literal otherwise. The only import added to the existing allowed-imports check is the detected token module itself; a version that references an unknown token expression is rejected like any other invalid version. Live previews receive a static copy of the token module.
- **Direct edits:** the Style colour strip shows the app's colours first as named swatches (then the existing swatches and wheel). Picking a token writes its expression and adds the import; the wheel writes a literal. The radius slider snaps within 1 px of a radius token and writes the token expression (the change builder does the same for padding/gap spacing tokens). Editing a value that is already a token expression rewrites the whole expression cleanly. After Keep the card reports `N of M values from your theme`.
- **CLI:** `--tokens <path>` (env `SWIPE_TOKENS`) picks an explicit tokens JSON or theme file; discovery logs `[swipe] tokens: source=… tokens=… skipped=…`.

Verified on 2026-12-19 on the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9) in the example app: a typed request produced a ProductCard version using `theme.spacing.lg`, `theme.radius.card` and `theme.colors.*` with `import { theme } from '../theme'`; Keep wrote it and the kept card read `9 of 16 values from your theme`; Style → fill → a named token swatch and Keep wrote `theme.colors.surfaceAlt`. In a fresh scratch app with only a W3C `tokens.json`, the kept version used `tokens.color.*`, `tokens.spacing.*` and `tokens.radius.*` with `import tokens from '../tokens.json'` (`16 of 26 values from your theme`); with the file removed, versions used literals only and the kept card showed no token line. With a Figma frame link and tokens together, the frame's `#FFFFFF` mapped to `theme.colors.surface` while non-token values stayed literals. Not verified: a bare React Native app with tokens, a physical phone, picking dark-variant tokens in the UI, and `--tokens` live on the simulator (unit-tested).

## Figma links

In the Ask composer, tap the link icon and paste a link to a Figma frame (in Figma, right-click the frame and choose **Copy link to selection**). Swipe renders that frame as the reference image instead of screenshotting the page, and sends a short summary of the frame's exact values (hex colours, corner radii, shadows, font family/size/weight, padding and gaps) to the model with the image. The usual shape rule applies: if the frame's shape differs from the component, Swipe asks what to take from it.

- **Token.** Swipe calls the Figma REST API with a personal access token. Create one at Figma: account menu → **Settings** → **Security** → **Personal access tokens** → **Generate new token** (see [Figma's personal access token instructions](https://developers.figma.com/docs/rest-api/personal-access-tokens/)). Give it the **`file_content:read`** scope, which is read-only and is all these calls need.
- **Give it to the server.** Set `FIGMA_TOKEN` in the environment of the Swipe server, or keep the token in a file and pass `--figma-token-file <path>` to `npx expo-swipe` (the flag wins over the environment variable). The token stays on the Mac: it is never sent to the app, written to disk, logged or included in a model prompt.
- **Without a token** the app shows one line: `Figma links need a Figma access token on the Mac running the Swipe server. Set FIGMA_TOKEN (or pass --figma-token-file <path> to npx expo-swipe).` and does not screenshot the sign-in wall.
- **Supported links.** `figma.com/design/…`, legacy `/file/…`, `/proto/…`, `/board/…`, `/slides/…`, `/deck/…`, embed links, and branch links (`/design/<file>/branch/<branch>/…`), each with a `node-id` query parameter (`12-345` in the URL becomes `12:345` for the API; `%3A` also works). A file link without a `node-id` is rejected with a message asking for a link to a specific frame. Ordinary non-Figma links still go through Chrome screenshots.
- **Rate limits.** Figma tracks limits per user, per plan. The image and node endpoints are Tier 1: 20 calls per month for View/Collab seats and Starter plans, and 10–20 per minute for Dev/Full seats on Professional, Organization and Enterprise plans. Swipe makes two calls per Figma link; a 429 is reported as a rate-limit message with Figma's `Retry-After` seconds when present.

Verified on 2026-12-19 on the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9) with a public Figma community file frame (`DataTalks.Club-event-banners`, node `3389:164`): the frame was attached in the example app, the shape prompt appeared, four versions streamed, the strip swiped and **Keep** wrote the frame's colours and Ubuntu font into `ProductCard.tsx`; an `example.com` link still took the Chrome screenshot path; without `FIGMA_TOKEN` the one-line message appeared with no screenshot. Figma calls took 6.3 s image + 1.2 s nodes cold and 1.5 s + 0.4 s warm. Not verified: a physical phone, branch links live, and live rate-limit responses (all covered by unit tests with fixtures).

## Mobbin inspiration (optional)

Search [Mobbin](https://mobbin.com)'s library of real app screens from the Ask composer and attach one screen as the reference image. It is off by default and needs a Mobbin account on a Pro, Team or Enterprise plan; there is no extra package to install.

- **Connect.** Run `npx expo-swipe mobbin login` on the Mac. It opens Mobbin's sign-in page in the browser and saves the login to `~/.swipe/mobbin.json` with file mode 0600 (`SWIPE_MOBBIN_TOKEN_FILE` overrides the path). `npx expo-swipe mobbin status` reports whether a login is saved and `npx expo-swipe mobbin logout` deletes it (both accept `--json`). Revoke Swipe's access on Mobbin's side at `https://mobbin.com/settings/mcp`. The login stays on the Mac: it is never sent to the app or included in a model prompt.
- **Turn it on.** Start the server with `--mobbin` (or `SWIPE_MOBBIN=1`). `npx expo-swipe doctor --mobbin` checks that a login is saved, and the server prints the same one-line fix at startup when it is not.
- **Use it.** In **Ask**, tap the sparkles icon (**Inspiration**, label `Mobbin inspiration`, shown only when the server runs with `--mobbin`), choose iOS or Web, search, and tap one screen. The app calls `POST /mobbin/search` and `POST /mobbin/image` on the Swipe server (behind the same token as every other route), the server downloads the full-size screen from Mobbin, and the app attaches it as the reference image labelled `Inspiration: <App> (Mobbin)`. A Mobbin screen can only be a reference, not **Add to component**. **Add component** and **New screen** have the same **Inspiration** button next to **Photo** and **Link**; the picked screen goes with that request as `image` and `inspiration`.
- **How it is used.** The prompts name the app and its Mobbin link as data and tell the model to use the screen only for layout, hierarchy and interaction patterns, not to copy its branding, copy, logos or exact visuals.
- **Limits.** Swipe uses Mobbin's Standard Search only (0 AI credits) and never Deep Search. Mobbin allows 60 requests per 60 seconds per user; a rate-limited search shows `Mobbin rate limit reached. Try again later.` and the server passes on Mobbin's `Retry-After`. Mobbin's high-resolution image URLs expire after 30 days.
- **Privacy.** Your search text goes to Mobbin, which sends queries to its AI query-interpretation providers (Vercel AI Gateway, Google Cloud and OpenAI); see [Mobbin's privacy and data page](https://docs.mobbin.com/mcp/privacy-and-data). The chosen screen then goes to the model with your request like any reference image.

Not yet verified on a simulator or phone with a live Mobbin account; the login, search, image download and error handling are covered by unit and route tests with stubbed Mobbin responses.

## Open UI in Add component

[Open UI](https://github.com/21ar/open-ui) is a public library of SwiftUI interaction snippets taken from real apps (169 snippets on 2026-12-22). Each one has a written guide, SwiftUI source and images. It has no React Native code, so Swipe never copies a snippet: the component you keep is written fresh in React Native.

- **Use it.** Select a component, open **Scope → Add component** and tap the **Open UI** icon. Search by title, app, category or tag, or leave the box empty to browse the first 24 snippets. Tapping a result fills the component name from its title unless you already typed one, fills the description if it is empty, and shows a removable chip. **Send**, preview, **Keep** and **Discard** work as for any added component.
- **How it is used.** The app sends only `openUi: { id }` with `POST /insert`. The server adds the snippet's short description (up to 1,000 characters), its guide (up to 12,000 characters) and its Swift source (up to 24,000 characters) to the prompt as data, with an attribution line. The prompt tells the model to keep the interaction, layout and motion and not to copy Swift types, names or branding. The largest image becomes the reference image, and the prompt says to use it for layout and motion only. A missing guide, source or image does not stop the request.
- **Always on.** There is no account, token or flag. The Mac needs to reach `raw.githubusercontent.com`. `POST /openui/search` sits behind the same token check as every other route.
- **Cache.** The first search downloads the catalog (about 4 MB) to `~/.swipe/openui/snippets.json`. It is refreshed after 24 hours, and the older copy is used when GitHub cannot be reached. A snippet's guide and image are cached the first time you use it. `SWIPE_OPENUI_CACHE_DIR` overrides the folder, and deleting it is safe.
- **Limits.** A search returns 12 results by default; the route accepts up to 24. The catalog download gives up after 30 seconds, the guide and image after 15 seconds each, and the whole lookup on **Send** after 30 seconds. Images must be PNG or JPEG and at most 4 MB. Errors show inline, and Add component still works without a snippet.
- **Licensing and attribution.** The Open UI repository has no license file. Swipe does not vendor or copy it into this repository, the package or your app; it is fetched at run time and cached in your home folder. The Swift is reference data only, the kept component is new React Native code, and each prompt credits Open UI and the source app.
- **Privacy.** Your search text is matched on the Mac and is not sent to GitHub. The chosen snippet's short description, guide, Swift source and image go to the model with your description.

- **In Ask.** The Ask input row has the same **Open UI** icon. Picking a snippet shows a removable chip, `Open UI: <title> — <app>`, and every request sent while it is shown carries `openUi: { id }` with `POST /redesign`. The prompts tell the model to apply the snippet's layout, hierarchy, interaction and motion to the existing component as inspiration, and not to copy its branding, copy, logos or exact visuals; the component keeps its hooks, exports, props and imports as in any Ask request. The snippet's image is attached only when you have not attached a photo, link screenshot or Mobbin screen. Covered by unit and route tests; not yet run on a simulator or phone.
- **New screen.** **Scope → Whole app → New screen** has the same **Open UI** icon. Picking a snippet shows the same chip and fills the description only when it is empty; the app sends `openUi: { id }` with `POST /generate/screen`. The prompt carries the same attribution, guide and Swift source and asks the model to use the pattern only for the screen's layout, interaction and motion, not its branding, copy, logos or exact visuals. The snippet's image is sent only when you have not attached a **Photo**, **Link** or **Inspiration** image. Unknown snippets answer `400`, GitHub failures `502` and timeouts `504`. Covered by unit and route tests only; not yet run on a simulator or phone.

Add component from a snippet was checked on the iOS simulator on 2026-12-23, not on a phone; the Ask and New screen icons are covered by tests only. Setup steps are in [Start from an Open UI snippet](docs/USING-IN-YOUR-APP.md#start-from-an-open-ui-snippet).

## React Native Reusables in Add component

[React Native Reusables](https://github.com/founded-labs/react-native-reusables) (RNU) is an MIT-licensed registry of copy-paste React Native components. Its NativeWind registry has 46 items; 37 are pickable after excluding 7 Clerk variants and 2 helper wrappers (counted on 2026-12-22). It has no upstream preview images. The component you keep is a fresh adaptation, not the upstream RNU file. To get the original, run `npx @react-native-reusables/cli@latest add <name>`.

- **Use it.** Select a component, open **Scope → Add component** and tap the **Reusables** icon. Search by name, title or description, or leave the box empty to browse. A Components/Blocks filter narrows the list. Tapping a result fills the component name from its title unless you already typed one (an `Example` suffix is added when the name would collide with a parent import or a React Native primitive), fills the description if it is empty, and shows a removable chip. **Send**, preview, **Keep** and **Discard** work as for any added component.
- **How it is used.** The app sends only `reusables: { name }` with `POST /insert`. The server adds the item's source (up to 16,000 characters) and up to 3 dependencies (up to 6,000 characters each, 12,000 combined) to the prompt as data, with an attribution line and a rule to translate NativeWind to `StyleSheet`. No image is attached. A missing dependency does not stop the request. A kept file starts with a one-line MIT comment crediting the item and its docs page.
- **Always on.** There is no account, token or flag. The Mac needs to reach `raw.githubusercontent.com`. `POST /reusables/search` sits behind the same token check as every other route.
- **Cache.** The catalog is downloaded to `~/.swipe/reusables/nativewind.json` and each item you use to `~/.swipe/reusables/items/<name>.json`. Entries are refreshed after 24 hours, and the older copy is used when GitHub cannot be reached. `SWIPE_REUSABLES_CACHE_DIR` overrides the folder, and deleting it is safe.
- **Limits.** A search returns 12 results by default; the route accepts up to 48. The catalog download gives up after 15 seconds, an item after 10 seconds, and the whole reference lookup on **Send** after 20 seconds. Errors show inline, and Add component still works without an item. An unknown item answers `400 unknown React Native Reusables component`, and sending more than one reference answers `400 choose one reference: openUi, reusables or luce`.
- **Licensing and attribution.** RNU is MIT licensed. Swipe does not vendor it; it is fetched at run time and cached in your home folder. Each kept file starts with a one-line comment crediting the item and its docs page with `MIT License, Copyright (c) 2025 Founded Labs`. License: https://github.com/founded-labs/react-native-reusables/blob/main/LICENSE.
- **Privacy.** Your search text is matched on the Mac and is not sent to GitHub. The chosen item's source and dependencies go to the model with your description.

Checked on the iOS simulator on 2026-12-23, not on a phone. Setup steps are in [Start from a React Native Reusables component](docs/USING-IN-YOUR-APP.md#start-from-a-react-native-reusables-component).

## Luce in Add component

[Luce](https://luceui.dev) is a set of eight MIT-licensed animated components for AI-app states: thinking, streaming, listening, an input bar, a working glow, a magic lasso, an image generator and a bot avatar. They ship as `@luce-ui/<slug>` packages drawn with Skia and Reanimated 4, and the site has no preview images. The component you keep is a fresh adapted component, not the Skia original, and it uses React Native's built-in `Animated`, not Reanimated or Skia. To get the real component, run `npx expo install @luce-ui/<slug>`.

- **Use it.** Select a component, open **Scope → Add component** and tap the **Luce** icon. Search by name or description, or leave the box empty to browse. Tapping a result fills the component name from its title unless you already typed one (an `Example` suffix is added when the name would collide), fills the description if it is empty, and shows a removable chip reading `Luce: <name> — @luce-ui/<slug>`. **Send**, preview, **Keep** and **Discard** work as for any added component.
- **How it is used.** The app sends only `luce: { slug }` with `POST /insert`. The server adds the component's prompt (up to 8,000 characters) and its `motion.md` (up to 4,000 characters) to the prompt as data, with an attribution line. The prompt rule forbids `@luce-ui/*`, Skia, lucide, Reanimated and worklets and asks for the built-in `Animated` API; a candidate that loads Reanimated or worklets is dropped. No image is attached. A missing prompt or motion file does not stop the request. A kept file starts with a one-line MIT header comment.
- **Always on.** There is no account, token or flag. The Mac needs to reach `luceui.dev`. `POST /luce/search` sits behind the same token check as every other route.
- **Cache.** The catalog (`llms.txt`), each component's prompt (`prompts/<slug>.md`) and `motion.md` are cached under `~/.swipe/luce/`. Entries are refreshed after 24 hours, and the older copy is used when luceui.dev cannot be reached. `SWIPE_LUCE_CACHE_DIR` overrides the folder, and deleting it is safe.
- **Limits.** A search returns 12 results by default; the route accepts up to 24. The catalog download gives up after 10 seconds, a prompt or motion file after 10 seconds, and the whole reference lookup on **Send** after 20 seconds. Errors show inline, and Add component still works without a component. An unknown component answers `400 unknown Luce component`, and sending more than one reference answers `400 choose one reference: openUi, reusables or luce`.
- **Licensing and attribution.** Luce is MIT licensed (`MIT License, Copyright (c) 2026 Arcangelo Fiore`, https://github.com/arkaf/luce/blob/main/LICENSE). Swipe does not vendor it; it is fetched at run time and cached in your home folder. Each kept file starts with a one-line comment crediting the component.
- **Privacy.** Your search text is matched on the Mac and is not sent to luceui.dev. The chosen component's prompt and motion guidance go to the model with your description.

Checked on the iOS simulator on 2026-12-23, not on a phone. Setup steps are in [Start from a Luce component](docs/USING-IN-YOUR-APP.md#start-from-a-luce-component).

## On-device models (optional)

Two small local jobs can run on Apple's on-device Foundation Model through Expo's experimental `expo-ai` module, when the app runs on an Apple Intelligence device with iOS 26 or later and the system model is ready — in Expo Go 58.0.9, which ships the `ExpoAI` module, or in a development build with `expo-ai` linked. Nexus Auto still generates every redesign, theme and layout alternative, and the Mac server still handles transcription, link screenshots and Adjust fallbacks — on-device is only for these two local jobs.

| Job | Runs on device | Still runs through Nexus / the Mac server |
| --- | --- | --- |
| Voice transcript cleanup | Rewrites the cleaned transcript into one short, clear request and swaps it into the text box (only if you have not edited it yet) | `POST /transcribe` still runs `whisper-cli` on the Mac server |
| Request chips | Suggests three short request chips for the selected component (name, file and primitive props) when **Ask** opens | Everything after **Send**: the plan, four versions, More like this, Keep, Adjust fallback, Theme and Navigation |

**Capability check.** `loadOnDeviceAssistant()` in `packages/swipe/client/src/onDeviceExpo.ts` runs the single check, `detectOnDeviceAssistant()` in `onDeviceRuntime.ts`. It looks for the `ExpoAI` native module (present in Expo Go 58.0.9 and in development builds with `expo-ai`), loads `expo-ai` only when that module exists, and calls `getAvailabilityAsync()`. Anything other than `status: 'available'` returns `null`. When it returns `null` — native module missing (older Expo Go or a build without `expo-ai`), an unsupported device, the model not downloaded or not ready, or any error — the panel behaves exactly as it did before on-device support: no chips, no extra UI, no errors, and the transcript goes into the text box unchanged. **Off switch:** `<SwipeProvider onDevice={false}>` skips the capability check entirely and forces that fallback; the prop defaults to `true`.

**Local job bounds.** Each local job is capped at 8 s (`ON_DEVICE_TIMEOUT_MS`) and falls back to today's behaviour on timeout, refusal or an unusable reply. The transcript appears in the text box immediately as before; cleanup only replaces it when it returns and the box still holds the raw transcript. Cleanup must be a non-empty string of at most 240 characters. Chips must be three distinct, non-empty strings of at most 60 characters; the chip prompt uses a closed JSON schema (`CHIPS_SCHEMA`) with native constrained output where the platform supports it. On the iOS 27 simulator a chip request took about 1.8–3.3 s (about 2 s on a cold Expo Go start), so the 8 s cap leaves headroom; an earlier 3 s cap was too short and silently produced no chips.

**Native module isolation.** `expo-ai` (`0.3.0`, experimental/private preview) is a native Expo module with no config plugin. It is listed in `example/package.json` and autolinks in a development build, and Expo Go 58.0.9 ships the `ExpoAI` module as well. Only the `expo-swipe/expo` entry references `expo` and `expo-ai`; the main `expo-swipe` entry never does, so a bare React Native app bundles without Expo packages. The example imports `SwipeProvider` from `expo-swipe/expo` and has `expo-ai` installed; the `require('expo-ai')` only runs when the `ExpoAI` native module is present. Apple's Foundation Models backend requires iOS 26 or later at runtime (the app can keep an iOS deployment target of 16.4+) and Xcode 26.4 or later to build; it needs an Apple Intelligence-capable device with the model enabled and ready. See Expo's `expo-ai` documentation and Apple's Foundation Models framework.

**Running it.** Expo Go: run `npm run server:phone` and `npx expo start` and open the app in Expo Go 58.0.9 or later. If the on-device jobs cause trouble, pass `onDevice={false}` to `<SwipeProvider>` in `example/App.tsx` and reload — that skips the capability check and disables both jobs. Dev-build path (optional): in `example/`, build and install a development build (`npx expo run:ios --device` or an EAS development build) on an Apple Intelligence iPhone with iOS 26 or later, run `npm run server:phone` and `npx expo start --dev-client` on the same Wi-Fi, and open the dev build.

## Measured timings

Unless noted, measurements are from the iPhone 18 Pro simulator (iOS 27.2) running the app in Expo Go, with the server on the same Mac. The server logs `[swipe] nexus <direction>: wait=<ms>ms response=<ms>ms model=<model>` for every Nexus call and `[swipe] worker warm: warmup=<ms>ms model=<model>` for every worker.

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

**5 requests in the app** (1 Send + 4 More like this taps, ProductCard, simulator with the default local server). Logged as `[swipe] first version ready in Nms` and `[swipe] all versions ready in Nms` from the send press; server timestamps and per-call logs alongside:

| Request | First version | All versions | Worker wait | Nexus response |
|---|---|---|---|---|
| 1 | 2292 ms | 5282 ms | 0 ms | 2155–5236 ms |
| 2 | 2720 ms | 5678 ms | 0 ms | 2688–5637 ms |
| 3 | 3054 ms | 5511 ms | 0 ms | 3022–5474 ms |
| 4 | 2483 ms | 3780 ms | 0 ms | 2424–3708 ms |
| 5 | 2435 ms | 3402 ms | 0 ms | 2395–3357 ms |

First version median 2483 ms (2.3–3.1 s); all four median 5282 ms (3.4–5.7 s). Calls answered by `deepseek-v4p1-flash-1214-ultrafast` took 2.2–3.7 s; requests 1–3 each had one to three calls answered by `glm-5p3-flash`, which took 5.0–5.6 s.

**On a real iPhone** (iPhone 16 Pro, iOS 27.3, Expo Go over `npx expo start --lan` and `npm run server:phone`): the app derived the Mac's address from Metro, fetched the token from Metro, and ran the whole flow — setup, selecting a component, Send, swiping, More like this and Keep (diff shown on the phone, file written, typecheck passed). One early request took 2514 ms to first version and 8751 ms for all four because three calls went to `glm-5p3-flash` (6.1–8.6 s); another had one `glm-5p3-flash` call at 57.3 s.

**5 requests on the real iPhone** (1 Send + 4 More like this taps, ProductCard, LAN mode):

| Request | First version | All versions | Worker wait | Nexus response |
|---|---|---|---|---|
| 1 | 2399 ms | 3180 ms | 0–1 ms | 2298–3071 ms |
| 2 | 2500 ms | 2725 ms | 0–1 ms | 2328–2647 ms |
| 3 | 2350 ms | 2889 ms | 0 ms | 2255–2771 ms |
| 4 | 2407 ms | 3282 ms | 0 ms | 2320–3174 ms |
| 5 | 2760 ms | 3041 ms | 0–1 ms | 2628–2951 ms |

All 20 calls were answered by `deepseek-v4p1-flash-1214-ultrafast`. First version median 2407 ms (2.35–2.76 s); all four median 3041 ms (2.73–3.28 s).

**5 requests with an image attached** (simulator, ProductCard, one Send plus four More like this taps, a reference image attached before the first request):

| Request | First version | All versions | Worker wait | Nexus response |
|---|---|---|---|---|
| 1 | 2388 ms | 3640 ms | 0 ms | 2240–3616 ms |
| 2 | 2255 ms | 4206 ms | 0–1 ms | 2211–3580 ms |
| 3 | 2367 ms | 2878 ms | 0–2 ms | 2593–3629 ms |
| 4 | 2251 ms | 2920 ms | 0–2 ms | 2183–2814 ms |
| 5 | 2200 ms | 3102 ms | 0–2 ms | 2049–2854 ms |

All 25 calls (plan plus four versions per request) were answered by `deepseek-v4p1-flash-1214-ultrafast`. First version median 2255 ms (2.2–2.4 s); all four median 3102 ms (2.9–4.2 s). Two earlier tries with vague prompts ("make it premium", "more premium") returned a clarifying question instead of versions.

**5 requests with an image attached on the real iPhone** (iPhone 16 Pro, iOS 27.3, ProductCard, LAN mode, one Send plus four More like this taps, a reference photo attached before the first request; first version read from the strip):

| Request | First version | All versions | Worker wait | Nexus response | Models |
|---|---|---|---|---|---|
| 1 | 2.9 s | 3.0 s | 1–2 ms | 2479–2998 ms | plan `glm-5p3-flash`, versions `deepseek-v4p1-flash-1214-ultrafast` |
| 2 | 2.4 s | 3.7 s | 0–2 ms | 2333–6994 ms | plan `glm-5p3-flash`, versions `deepseek-v4p1-flash-1214-ultrafast` |
| 3 | 2.6 s | 3.0 s | 0–2 ms | 2009–3010 ms | all `deepseek-v4p1-flash-1214-ultrafast` |
| 4 | 2.8 s | 3.6 s | 1–2 ms | 2239–3600 ms | all `deepseek-v4p1-flash-1214-ultrafast` |
| 5 | 2.6 s | 2.9 s | 0–4 ms | 2063–2887 ms | all `deepseek-v4p1-flash-1214-ultrafast` |

First version median 2.6 s (2.4–2.9 s); all four median 3.0 s (2.9–3.7 s). The two `glm-5p3-flash` plan calls took 2.5 s and 7.0 s; the other 23 calls were `deepseek-v4p1-flash-1214-ultrafast` at 2.0–3.7 s.

**5 requests with an image attached on the real iPhone, strip UI** (iPhone 16 Pro, iOS 27.3, ProductCard, LAN mode, the `tailwindcss.com` screenshot attached with **Everything** chosen, one Send plus four More like this taps; first version read from the strip):

| Request | First version | All versions | Worker wait | Nexus response | Models |
|---|---|---|---|---|---|
| 1 | 4.9 s | 9.3 s | 0–3 ms | 3654–9333 ms | plan `glm-5p3-flash`; versions `deepseek-v4p1-flash-1214-ultrafast` ×3, `glm-5p3-flash` ×1 |
| 2 | 4.5 s | 5.9 s | 1–5 ms | 2640–5868 ms | plan `deepseek-v4p1-flash-1214-ultrafast`; versions `deepseek-v4p1-flash-1214-ultrafast` ×2, `glm-5p3-flash` ×2 |
| 3 | 4.5 s | 9.1 s | 1–3 ms | 3331–9071 ms | plan `deepseek-v4p1-flash-1214-ultrafast`; versions `deepseek-v4p1-flash-1214-ultrafast` ×2, `glm-5p3-flash` ×2 |
| 4 | 4.6 s | 6.0 s | 0–3 ms | 2866–5967 ms | plan `glm-5p3-flash`; versions `deepseek-v4p1-flash-1214-ultrafast` ×3, `glm-5p3-flash` ×1 |
| 5 | 4.8 s | 9.7 s | 0–2 ms | 3339–9748 ms | plan `deepseek-v4p1-flash-1214-ultrafast`; versions `deepseek-v4p1-flash-1214-ultrafast` ×2, `glm-5p3-flash` ×2 |

First version median 4.6 s (4.5–4.9 s); all four median 9.1 s (5.9–9.7 s). 10 of the 25 calls went to `glm-5p3-flash` (2.9–9.7 s); the other 15 went to `deepseek-v4p1-flash-1214-ultrafast` (2.6–9.7 s).

**Voice transcription** (simulator, server on the same Mac, `ggml-small.en.bin`): a 3.5 s WAV of spoken text sent straight to `POST /transcribe` took 1332 ms; a 718 KB in-app recording (about 22 s, silent) took 2339 ms from Stop to transcript in the chat box.

**Link screenshots** (simulator, server on the same Mac, headless Google Chrome, 1280x900 PNG): `https://example.com` took 1043 ms and 1568 ms from the app and from `curl`; `https://tailwindcss.com` took 2300–2372 ms. `Match this` with a link screenshot sent the image to Nexus and the agent answered with a clarifying question because the page was not a product-card design; with a photo the same action returned a plan and four versions.

## Known limits

- **Real iPhone tested through the full flow, not every component.** The ProductCard flow (Send, swiping, More like this, Keep) and the five-request measurement were run on an iPhone 16 Pro in Expo Go with LAN mode and the token; other components were checked on the simulator. A physical phone needs `npm run server:phone` and `npx expo start --lan` on the same Wi-Fi.
- **Phone coverage is ProductCard on one iPhone.** The ordered walkthrough in [`PHONE-TESTS.md`](PHONE-TESTS.md) was run on an iPhone 16 Pro (iOS 27.3) in Expo Go with LAN mode: chat, plan and follow-ups, the clarifying-question flow, Keep and restore, photo-library and camera attach, the design overlay with opacity slider and Hide/Show, Match this, voice (real speech, silence and missing `whisper-cli`), link screenshots (bare link, link with words, private and non-HTTP errors, missing Chrome) and the image-attached timings above. Other components were checked on the simulator only, and the phone run used Expo Go over Wi-Fi, not a standalone build.
- **Android is not supported yet.** Some Android problems have been fixed from the source and with automated tests, such as finding the server from an emulator, the back button and the keyboard. Swipe has never been run on an Android emulator or device, so expect other problems.
- **Development mode only.** Production builds are not supported; the Babel plugin turns itself off in production.
- **Pinned stack.** Built against Expo SDK 58, React 19.3 and React Native 0.88.2. Tap-to-source and hiding the render error dialog rely on React Native internals and may break on other versions.
- **Function components only**, one component at a time, no class components.
- **Hooks must match.** A version keeps the original's hook signature. If they differ, the version is asked for once more with that reason, and dropped if the second reply differs too (state would reset if it were shown).
- **Keep needs an unchanged file and git.** Keep refuses with HTTP 409 if the file changed since the versions were made. Without git the file is still written, but the diff is empty.
- **LAN mode is for trusted Wi-Fi only.** Metro serves the token to any device on the same network at `/swipe-token`, so the token keeps stray devices out of the server but is not a secret from your LAN. Use LAN mode only on a network you trust, or `--remote` with pairing from untrusted networks.
- **Remote mode is a development tunnel.** `--remote` needs `cloudflared` and Metro running; it keeps the Swipe server on `127.0.0.1`, connects to Metro there, and exposes both through two Cloudflare quick tunnels with no uptime guarantee, a 200 in-flight request cap, no SSE, rate limits on rapid tunnel creation, and TLS terminated at Cloudflare's edge. The Mac must stay on. The pairing code is single-use and expires after 10 minutes; the device credential and the Metro session credential last 24 hours (or until revoked or the server stops). The Metro credential is in the URL path of the hand-off link because the development launcher cannot send headers or cookies, so anyone with the link or Cloudflare's edge can load the app's source while the server runs; it cannot reach the Swipe server, and `/swipe-token` is blocked through the proxy. The development build's native dev-menu/inspector sockets connect to the origin root without the credential and are rejected; Fast Refresh works through the proxy. Expo Go cannot use the one-link launch URL, and bare React Native debug builds have no equivalent link. A real phone and a development build installed from EAS are not yet verified.
- **Link screenshots need Google Chrome on the Mac.** Links are screenshotted at 1280x900 (top of the page only) with a 15 s timeout and a 4 MB cap; only `http://` and `https://` are accepted and private or local addresses are refused. Without Chrome the panel says so clearly. No video input.
- **A link screenshot fails if the page loads anything private.** Chrome sends every request through a loopback proxy in the server that checks each host, so a redirect, frame or image pointing at a private or local address is refused and the whole screenshot fails with `blocked-address`. The page is not captured without the blocked part.
- **Voice needs `whisper-cli` and a model.** Voice input requires `whisper-cli` on the server's `PATH` and a `ggml-small.en.bin` or `ggml-medium.en.bin` model in `~/.cache/hyperframes/whisper/models` (or the env overrides above); without them the panel shows a clear error. Uploads are capped at 10 MB; transcription times out after 60 s. Only WAV, FLAC, MP3 and OGG uploads are accepted.
- **Reference images are downscaled.** The phone sends at most 1280 px on the longest side, JPEG, under 1.5 MB; the server refuses images over 4 MB decoded (image/jpeg, png, webp or gif). Ask keeps the last 20 messages of each of the 10 components used last, in memory only; closing the panel keeps them, and turning Swipe off or reloading the app clears them.
- **Requires `claude` on your `PATH`** unless you use `--model apple`; the server shells out to `claude` for every version. Scripts use POSIX `VAR=value` syntax, so Windows is untested.
- **Nexus latency is variable.** First versions are usually 2–4 s, but one session saw 23–30 s while Nexus itself was slow. Nexus Auto routes between `deepseek-v4p1-flash-1214-ultrafast` and `glm-5p3-flash`: over 15 generation jobs on 0.9.0 the deepseek calls averaged 5.7 s (slowest 17.7 s) and the glm calls 25.1 s (slowest 58.7 s). A model request that takes longer than 90 s is dropped and not asked again; `--ask-timeout <seconds>` (env `SWIPE_ASK_TIMEOUT`) changes that limit. With `--remote`, keep it under 100 s: Cloudflare ends a tunnelled request that waits longer, and a Keep that needs the model (`POST /adjust`) waits for its reply.
- **Style and direct manipulation edit the component's own stylesheet.** Controls target the style referenced by the root element (`style={styles.<name>}`) in the same file's `StyleSheet.create`; with an inline root style or one imported from another file there are no resize handles, and corner radius, border width and shadow cannot be edited. Width, height, border width and `boxShadow` are added to the root style when absent; shadow uses a fixed `boxShadow` preset. Fill uses `backgroundColor`, text uses `color` and border colour uses `borderColor`; other colour properties are not listed. The old padding and gap sliders and the Size/Reorder tabs are gone: width and height are changed with the eight handles on the outline, and reorder is a drag on the component itself (equal thirds of the component's frame map to its static children; children rendered from data show an unsupported message).
- **Adjust values that are not literals are not previewed unless they are design tokens.** Design-token expressions (for example `theme.colors.accent`) are rewritten whole by the deterministic AST edit and the detected token module is the only added import; other non-literal values (for example `colors.brand` when no token model exists) cannot be edited deterministically, so live preview skips them and Keep sends Nexus one request with the exact values, validated with the same checks as versions (a failing reply is not written). Resize and reorder edit only the component's source, not its parent's layout. **Delete** removes the JSX usage you tapped, with the elements inside it and an import that is no longer used (`POST /delete`). In development the Babel plugin notes the file and position of each component's JSX in a side table, not in a prop, and the overlay sends the tapped one. A usage in a file where the plugin wraps no component, an element made by `cloneElement` or `createElement`, and a version of the parent that is only being previewed are not noted. Without that note the server deletes the usage only when it is the only one in the app; otherwise it changes nothing and names the files, or says how many usages there are. It does the same when a parent with several usages changed after the app loaded it. That search covers every folder of the app except hidden folders, `node_modules`, `ios`, `android`, `assets`, `coverage` and build output; tests are skipped, and stories count only when nothing else renders the component. Relative imports, `paths` and `baseUrl` of the closest `tsconfig.json` or `jsconfig.json` (not of a file it extends) and index files are followed; an import by the name of a workspace package, a `<UI.Card />` tag and a usage in the component's own file are refused. Inside a list callback the usage is replaced with `null`, so every item disappears, and the component file itself is left in place. **Add to component** copies the picked image to `assets/swipe-image-<id>.jpg` on Keep and relies on Nexus writing `require('../../assets/swipe-image-<id>.jpg')`; the preview resolves that require to the picked image in memory.
- **App-level Theme and Navigation were verified on the simulator only.** Theme (four themes in parallel, live app-wide recolor, strip swiping, Keep with diff, Discard), Navigation (four layouts using bottom tabs, drawer, native stack with header menu and tabs with header menu, live preview, state reset on navigator change, Keep with diff, Discard) and the app-level menu were exercised on the iPhone 18 Pro simulator with screenshots. A physical-phone pass of the new `PHONE-TESTS.md` steps is pending.
- **Theme discovery and shape are strict.** Swipe picks the best-named source file matching theme/colors/palette that has color literals and exports; theme candidates must keep the same exports, type declarations and object key paths, cannot import packages, and must use color string literals. Live theme preview only reaches components that read the example's `useTheme()` runtime; in the demo the product card, badge and quantity stepper keep literal colors so Adjust mode's color wheels stay literal. A theme file that imports other modules or computes colors is rejected by the theme check.
- **Navigation alternatives use what the root layout imports.** Candidates may import only modules the current layout file already imports (plus `react` and `react-native`) and packages listed in `package.json`; the demo's baseline layout therefore imports all installed navigators (`@react-navigation/native`, bottom-tabs, drawer, native-stack, gesture-handler, safe-area-context). Layouts are validated with parse, compile, import and export checks, then test-rendered; failures are dropped. Hook signatures are not required for layouts because the layout remounts whenever the navigator version changes (screen state resets). Adding a package or a new screen that the baseline layout does not import means adding it to that file first.
- **Add a component and New screen were checked on the simulator only.** On 2026-12-23 Add component from Open UI, Reusables and Luce picks, its placement and props, and New screen previews and Keep with the home-screen link were run on the iOS simulator, not on a physical phone. Rollback and `409` conflicts are covered by unit and route tests with fake Nexus replies. New screen in React Navigation apps (registration in the root layout's navigator) is covered by unit and route tests only. Their **Photo**, **Link** and **Inspiration** reference inputs are covered by unit tests of the request payload and the panel helpers only.
- **Open UI in New screen is checked by tests only.** The New screen Open UI toggle, chip, request field, prompt block and route errors are covered by unit and route tests; the flow has not been run on a simulator or phone.
- **Open UI in Add component was checked on the simulator only**, not on a phone. Open UI content can change or disappear without a Swipe release.
- **React Native Reusables in Add component was checked on the simulator only**, not on a phone. The output is an adaptation, not the upstream component, and RNU content can change or disappear without a Swipe release.
- **Luce in Add component was checked on the simulator only**, not on a phone. The output is an approximation built with React Native's built-in `Animated`, not the Skia original, and Luce content can change or disappear without a Swipe release.
- **Multi-file candidates use a marker.** A Theme or Navigation reply may include extra files by putting each file in its own fenced block with `// file: <relative path>` first. A single block without a marker is the target file; a reply with several fenced blocks and no markers is dropped rather than guessed at. Keep checks every target file is unchanged since the candidates were made, writes all files via temp files and renames with rollback, and returns one combined `git diff` including new files. The demo prompts normally produce one file each; the multi-file path, combined diff, 409 conflict and validation drops are covered by server tests with fake Nexus replies rather than the live demo.
- **Movable menu verified on the simulator only.** Docking the pill at the bottom and top by the grab handle and by the background between buttons, panels opening upward or downward by dock, the version strip with the pill at the top and bottom, a top-dock request through to Keep, collapsing to the left and right edge bubble, dragging and snapping the bubble, hiding from the pill and from the bubble and restoring by tapping and by swiping the edge tab inward, the bubble that turns Swipe off when nothing is selected, resize handles, delete preview/undo, the Style colour wheel, strip swiping and Discard were exercised on the iPhone 18 Pro simulator (iOS 27.2) in Expo Go with screenshots. Not verified in this pass: a physical phone, reorder drag, delete Keep, Theme and Navigation after the merge, and toggling the system Reduce Motion setting (the code path is wired to `AccessibilityInfo`).
- **Pill menu verified on the simulator only.** The toolbar, Ask composer (keyboard, microphone, photo picker, camera, link), Style properties (fill, text, border, radius, shadow), resize handles, reorder drag, delete preview/undo/keep, other-instance outlines, Scope and the add-to-component flow were exercised on the iPhone 18 Pro simulator with screenshots. Not verified: a physical phone, the camera capture path (the simulator opened its camera UI but cancel was tested, not a capture), a real spoken request through the microphone, and non-literal Adjust fallbacks (covered by server tests).
- **The example's Stage 1 checks** are hidden by default (`EXPO_PUBLIC_STAGE1_CHECKS=1` shows them) and cover tap-to-source only, not redesigns.

## Credits

### Third-party libraries

- [Expo](https://expo.dev) SDK 58 (`expo` ~58.1.4, `expo-status-bar` ~58.0.6, `babel-preset-expo` ~58.0.31) and [Expo Go](https://expo.dev/go)
- [React](https://react.dev) 19.3.0 and [React Native](https://reactnative.dev) 0.88.2
- [Babel](https://babeljs.io): `@babel/core`, `@babel/parser`, `@babel/types`, `@babel/preset-typescript`, `@babel/preset-react`, `@babel/plugin-transform-modules-commonjs`
- [TypeScript](https://www.typescriptlang.org) 6.0.3
- [Bun](https://bun.sh) 1.4.2 for tests
- [Claude Code](https://claude.com/claude-code) CLI, run through Nexus

### Open UI

[Open UI](https://github.com/21ar/open-ui) content is read from GitHub at run time. The repository has no license file, so Swipe does not redistribute it; each prompt credits the snippet, its source app and the guide link.

### React Native Reusables

[React Native Reusables](https://github.com/founded-labs/react-native-reusables) content is read from GitHub at run time. It is MIT licensed (`React Native Reusables, MIT License, Copyright (c) 2025 Founded Labs — https://github.com/founded-labs/react-native-reusables/blob/main/LICENSE`), and each kept file starts with a one-line comment crediting the item and its docs page with `MIT License, Copyright (c) 2025 Founded Labs`.

### Luce

[Luce](https://luceui.dev) content is read from luceui.dev at run time. It is MIT licensed (`Luce, MIT License, Copyright (c) 2026 Arcangelo Fiore — https://github.com/arkaf/luce/blob/main/LICENSE`), and each kept file starts with a one-line comment crediting the component.

### AI coding tools

Swipe was built in Claude Code through [Fireworks Nexus](https://ultra-fast-buildathon.fireworks.ai) Auto, which also answered the live redesign requests in the app. Auto usually chose `deepseek-v4p1-flash-1214-ultrafast`, and in some logged runs also chose `glm-5p3-flash` for plan and version calls (see the measured timings above, where for example 10 of 25 calls in one image-attached run went to `glm-5p3-flash`, and one real-iPhone call took 57.3 s). Requests from stages 2–4 ran before model logging was added, so they are not part of that record.

### Dec 16–17 prototype

Before this repo, a throwaway prototype measured the risky parts on Dec 16–17, 2026:

| Question | Result |
|---|---|
| Can a running app swap in new component code without a reload? | Yes. New code was usable 129–165 ms after saving. |
| Is switching smooth? | Yes. 100 switches, 16.7 ms median frame, 18.7 ms worst. |
| Does state survive? | Yes, when the hooks match. If they differ, only that component resets. |
| Can Nexus write four versions quickly? | First ready in 2.6–3.6 s. All four in 5.6, 6.7 and 10.0 s over three rounds. |
| Is the code good? | 12 of 12 compiled, kept state and passed behaviour tests. |

The prototype also found the lessons this build follows: render every version through one stable host component, compare hooks by normalised signature, put the swipe gesture on Swipe's own bar rather than on the component, test-render each version before offering it, and strip code fences from replies.
