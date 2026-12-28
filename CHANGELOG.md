# Changelog

All notable changes to `expo-swipe` are recorded here. Releases are also published on the [GitHub releases page](https://github.com/airowe/swipe/releases).

## [Unreleased]

## [0.13.1] - 2026-12-28

### Fixed

- `--remote` works on networks that block outgoing UDP. Swipe waits for `cloudflared` to connect, and starts the tunnel again over HTTP/2 if it has not connected after 10 seconds. The link was printed without a working tunnel.
- `--remote` checks that the public addresses answer before it prints the link. If they do not answer within 30 seconds, it prints a warning with the link and says when they start to work.

## [0.13.0] - 2026-12-28

### Added

- A guide to [running Swipe on a server](https://github.com/airowe/swipe/blob/main/docs/SERVER.md).
- With `--remote`, a server without a terminal can print a new pairing link. It shows the `kill -USR2` command to use.
- Link screenshots find Google Chrome or Chromium on Linux.

### Fixed

- `--remote` tries a tunnel that does not start three more times. It gave up after the first try and stayed off until a restart.
- The 10 minutes of the first pairing link start when the link is printed, not while the tunnels are starting.
- On Linux, `doctor`, `init` and the server point to install pages instead of Homebrew commands.
- `doctor` fails when Claude Code is installed but not signed in. It passed, although the app sends you to `doctor` for that problem.
- `new --prompt` stops before writing anything when Claude Code is not signed in. It created and installed the app first, then failed.
- `new` commits the scaffold when `npm install` fails. The app was left without a git repository, so Keep had no diff to show.

## [0.12.0] - 2026-12-26

### Changed

- Swipe uses Haiku through Claude Code unless you pass `--model`, even when Fireworks Nexus is connected. It used to switch to Nexus on its own, and every redesign failed if the Nexus plan did not include its `auto` model. To keep using Nexus, start Swipe with `--model auto` or set `SWIPE_MODEL=auto`.
- `doctor` checks the Nexus connection only with `--model auto`.

### Fixed

- When your account cannot use the chosen model, the app says so and suggests another `--model`. It said only that the request failed.

## [0.11.3] - 2026-12-26

### Fixed

- `init` and `new` keep Swipe's code out of production bundles. They used an `import`, which left about 0.3 MB of unused code in the bundle even though Swipe never ran there. To change an app set up earlier, see [Before you ship](https://github.com/airowe/swipe/blob/main/docs/USING-IN-YOUR-APP.md#before-you-ship).
- `doctor` and `init` recognise a `SwipeProvider` loaded with `require`. `doctor` reported it as not mounted.

## [0.11.2] - 2026-12-26

### Fixed

- Keeping a Delete removes the outline and its label along with the component. They stayed around an empty space until the kept card was closed.

## [0.11.1] - 2026-12-26

### Fixed

- On Android, the outline sits on the selected component. In Expo Go it was drawn too high by the height of the status bar.
- On Android, the menu stays fully above the keyboard. The keyboard covered its bottom row on phones with a navigation bar.
- On Android, sliders and the colour wheel follow the finger for the whole drag. The value jumped when the menu grew or the finger left the control.
- Opening the keyboard no longer scrolls the top of the selected component out of sight or under the screen's header.

## [0.11.0] - 2026-12-25

### Fixed

- A paired phone can no longer change files that tools run on your computer: `*.config.*` files such as `metro.config.js`, dotfiles, and Expo Router's `+api`, `+html` and `+middleware` files. Editing one could have run code on the computer.
- The in-app messages for an unreachable server and a rejected token now name `npx expo-swipe --lan` instead of a script that exists only in the Swipe repository.
- `SECURITY.md` now states what the default mode does not protect against, where each credential is kept, and what is sent to the model. Several statements the pairing changes had made untrue are corrected.
- The overlay fits large text sizes: the version strip, panels, buttons, selection label, chat log and status lines grow, wrap or scroll instead of clipping. Icons keep their size when the phone's text is enlarged.
- `init --write` applies all of its edits or none; a failed write no longer leaves the app half set up.
- `init` no longer edits a config that links to a file outside the app folder; it prints a manual step.
- `init` and `doctor` recognise the Swipe Babel plugin inside conditions, spreads, variables and ES module configs, so `init` no longer adds it twice, which made Babel fail with "Duplicate plugin/preset detected".
- `init` no longer drops plugins from a Babel config that spreads another one; it prints a manual step.
- `init` creates `.cjs` configs in apps whose `package.json` sets `"type": "module"`. The `.js` ones it wrote failed with "require is not defined".
- `init --lan` prints a manual step when `metro.config.js` replaces the server settings the token route needs, instead of adding a route that never answers.
- The server no longer hangs at start when `nexus claude status` does not answer: after 10 seconds it says so and uses Claude Code. `doctor` and `new --prompt` had the same hang. Stopping the server during start-up leaves no command running.
- Refused `--port`, `--pool-size`, `--ask-timeout` and `--metro-port` values now name the allowed range.
- A misspelt subcommand now lists the subcommands and suggests the closest.
- `--help` now describes `--remote` and `--device-label` correctly.
- `doctor --pr` says when the app folder is not in a git repository.
- Delete removes only the usage you tapped, from the file you tapped it in. It removed every usage in the first parent it found. If Swipe cannot tell which one you tapped, it changes nothing and lists the files, or says how many usages there are.
- The Delete preview marks every item that will go, such as all rows of a list.
- Delete finds the parent in `app/`, a root `App.tsx` or any other app folder, also through path aliases, index files and renamed imports. It only looked in `src/`, so it failed in apps made by `expo-swipe new`.
- Delete no longer edits a test file, or a file that renders a different component with the same name.
- Delete no longer breaks `return<Card />` written without a space, and says that nothing was changed when it has to refuse.
- Theme and layout versions can no longer add or replace Git, tool or config files such as `.git/config` or `babel.config.js`.
- Theme and layout versions are refused if they load a module that is not allowed, however it is written (`require`, `import()`, `import x = require`). Component versions that hide a `require` call are refused too.
- Revoking a phone ends its open requests and app downloads immediately. A request already in progress could still write a file.
- Remote mode blocks three more Metro developer routes that open the editor, open a debugger or create a file.
- A style edit no longer overwrites changes made to the file while it was being prepared.
- Swipe never writes through a link that appears after its path check.
- The pairing lockout also holds when guesses arrive at the same time.
- Very long files no longer freeze the server while hooks are checked.
- Every control in the Swipe menu has a touch target of at least 44 points. Slider rows and the request-chip row are a little taller.
- VoiceOver and TalkBack can adjust sliders and the colour wheel, move the menu, resize and reorder. These were drag-only.
- Screen readers name every Swipe control by what it does and say when it is open, checked, unavailable or busy. The on and off buttons are now labelled "Turn on Swipe" and "Turn off Swipe".
- Swipe speaks progress, results and errors to screen readers.
- Screen readers stay inside an open Swipe sheet.
- Placeholder text and the menu's grab bar are easier to see.
- Swipe no longer animates scrolling to the selection when Reduce Motion is on.
- Swipe finds the server on your Mac from an Android emulator without `--lan`.
- Swipe no longer fails with "Invalid URL" when the app runs from a bundle built into it.
- Pairing links work in React Native apps that do not use Expo.
- On Android, the back button closes what is open in Swipe instead of leaving the screen.
- Diffs and code use a fixed-width font on Android.
- Ctrl-C always stops the server: within 5 seconds if a request is still open, at once if pressed twice. An open connection could keep it running indefinitely.
- If the `--remote` tunnel fails to start for an unexpected reason, Swipe says so in one line and keeps running.
- Starting Swipe in a folder with no `package.json` now says so instead of starting.
- Passing a folder to `--token-file` no longer changes that folder's permissions.
- `--version` works on every subcommand.
- Clearer messages when `init` cannot write or the port is refused.
- Apps using the Swipe Babel plugin start faster and use less memory. Every file that imports `react` or `react-native` got a namespace import of it, which made Metro copy all of that package's exports again in each file.
- Wrapped components add less work to each render while Swipe is idle: one store subscription instead of two.
- The first redesign after starting the server no longer waits for the compiler to load.
- Ctrl-C while a remote tunnel is still starting now stops `cloudflared` instead of leaving it running.
- Starting the server directly prints a one-line error instead of a stack trace when it cannot start.
- `expo-swipe new --prompt --dry-run` no longer runs the Nexus status check.
- An apostrophe in JSX text, such as `<Text>Don't</Text>`, no longer hides later hooks from the hook check.
- The Babel plugin no longer wraps capitalised functions that are not components, such as factories and constructors.
- New screen adds the route to a typed React Navigation param list, or tells you what to add when it cannot.
- Previews of components that use `require('./photo.png')` or side-effect imports now work.
- Keep and Delete no longer add a final newline to files that had none.
- Delete also removes the import that is no longer used, and the empty line it left.
- Diffs of large files are much faster: 8 ms instead of 438 ms on a 5,000-line file.
- The phone stays paired when a proxy or another service answers 401, and when the app is opened once against a different server. Only the Swipe server refusing the current token unpairs.
- A version that crashes just after it appears, in an effect, is dropped instead of being shown.
- The New screen form stays inside the window and scrolls when it is too tall.
- Switching between iOS and Web in Mobbin search searches again instead of leaving the old platform's results.
- Error messages no longer start with internal text such as "Swipe: insert failed:".
- The pill stays above the keyboard on Android.
- When no version comes back, the phone now says why, for example that `claude` is not signed in or that a version used a module that is not allowed. It used to say only "No usable versions came back", with the reason in the server log.
- A number in an Ask request, such as "make 2 columns", is no longer taken as a choice of version 2. "Version 2", "use #2", "the second one" and "2" still are.
- If `claude` stops starting while Swipe is running, for example after its login expires, waiting requests now fail with a clear message instead of waiting forever.
- The server no longer keeps every finished job, with its images and sources, in memory for the whole session. A finished job is dropped once it is outside the 30 most recently used and has been idle for 30 minutes.
- The Figma token and the Mobbin login are no longer sent on when a server answers with a redirect.
- Figma and Mobbin responses are limited in size.
- Requests without a token no longer count as failed logins, so a web page on the Mac cannot lock the simulator out in `--lan` mode this way. Wrong tokens still lock out after five tries.
- The failed-login limiter forgets addresses once their failures expire.
- Diffs and `--pr` handle Expo Router file names such as `app/[id].tsx` correctly when a similarly named file exists.
- A malformed request path is answered with 400 instead of 500.
- **Slow Nexus routes no longer time out at 60 s.** Nexus Auto sends some asks to `glm-5p3-flash`, which in a 15-job run on 0.9.0 averaged 25.1 s and took up to 58.7 s, right at the old 60 s limit for one model request; a request that timed out was dropped as `ask failed: claude timed out after 60000ms` and not asked again. The limit is now 90 s, and `--ask-timeout <seconds>` (env `SWIPE_ASK_TIMEOUT`, 10–600) changes it (`--model apple` keeps its own 120 s limit). A request that never answers is still dropped at the limit, and the retry of rejected versions is unchanged. With `--remote`, keep the limit under 100 s, since Cloudflare ends a tunnelled request that waits longer and a Keep that needs the model waits for its reply. Covered by tests; not yet measured on a live run.
- **A reply that imports a name twice is merged instead of dropped.** A model reply such as `import { useRef } from 'react'` next to `import { useCallback, useRef } from 'react'` failed to compile with `Identifier 'useRef' has already been declared` and was dropped or asked for again. Swipe now merges the imports of each module that binds a name twice into that module's first import (`import { useRef, useCallback } from 'react'`) before any check runs, so the merged source is what is compiled, previewed, kept and diffed, and no second model call is made. Repeated default, named and namespace imports are merged, repeated names are kept once, `import type` and inline `type` names stay type-only unless the same name is also imported as a value, and the first import keeps its place and comments. Side-effect imports, other modules and files without a duplicate are left byte for byte as written. The source is left unchanged, so the existing check still reports the error, when the merge is not safe: one name bound to different imports or modules, two default names, a namespace import with named imports, import attributes, a comment inside a merged import, or a result that still does not parse. It applies to model replies in Ask, Add component, New screen, Theme, Navigation, the Adjust fallback and `expo-swipe new --prompt`, and never to files read from the project. Covered by unit tests and Ask and Add component job tests; not yet measured on a live run.
- **`doctor` and `init` no longer contact GitHub, the git remote or Metro for modes that are off.** They ran `gh auth status`, `git ls-remote` and a Metro probe every time and then reported the result as `N/A`; these now run only with `--pr` or `--remote`.
- **A port that is taken gives one clear line.** Starting a second server printed a Node stack trace, and with `--lan` or `--remote` it first overwrote the running server's `.swipe-token`, so the phone was refused. It now says `Port 4318 is already in use. Stop the other server, or pass --port <n>.`, exits 1 and leaves the token file alone. A token file that cannot be written is reported the same way.
- **`--help` always prints the help.** `expo-swipe mobbin --help` answered `Missing mobbin action`, and any `--help` failed when an environment variable such as `SWIPE_PORT` was invalid. `--version` had the same problem.
- **A wrong app folder is refused.** `--root` with a folder that does not exist started the server anyway, and `doctor` reported that git is not installed; both now say the folder is wrong and exit 1. `init` refuses a folder without a `package.json` instead of writing `babel.config.js` into it. An empty path, as from an unset shell variable (`--root "$APP"`, `new "$APP"`), is refused instead of meaning the current folder.
- `expo-swipe new --prompt` no longer suggests `--model apple` when `claude` is missing, since it refuses that model, and an invalid `SWIPE_METRO_PORT` is no longer reported as `--metro-port` by `doctor` and `init`.
- `--help` lists `--metro-port` for `doctor` and `init`, and the READMEs and guide now cover `--model`, `--tokens` and `--figma-token-file` and quote the messages the app and server really show.
- **A Style edit no longer writes the same style key twice.** A key written as `['padding']`, or one a model reply repeated next to the old value, ended up twice in the style object (TypeScript error TS1117). The existing key is now updated in place.
- **A Style edit lands in the right place and keeps what is around it.** A new key goes after a spread such as `...base` instead of before it, where the spread could override it; two style sheets in one file that share a style name are edited separately; a component with an early `return` (for example a loading state) is edited at its final return; comments in and above a style, the quote style, CRLF line endings, a byte order mark and a missing final newline are kept.
- **Tokens from a W3C `tokens.json` work after Keep.** Kept code read `tokens.color.brand`, which in the imported JSON is an object and not a color, so the style only worked in the preview. It now reads the value itself, for example `tokens.color.brand.$value.hex`. Tokens whose value a style cannot use as written (a `rem` dimension, a transparent or hex-less color object, a shadow object) are no longer offered.
- **Token edits respect the file's own imports.** A Style edit uses the name the file imports the theme by (`import { theme as t }`), no longer adds a second import that clashes with an existing one, and puts a new import after the existing ones and after `'use dom'`. Files that already use `Colors[scheme]`, `theme.spacing[2]` or a theme value outside the token list are no longer rejected as `unknown token`.
- **Add component puts the component in the one you selected.** In a file with a default export and a named component after it, the new component went into the default export. It now goes into the named one.
- **Added imports leave the file as it was.** Add component, New screen, `init` and navigator registration keep a comment after the last import (such as `// eslint-disable-line`) on its line, stay below `'use dom'` and a byte order mark, and use the file's CRLF line endings.
- **`init` no longer takes `Fragment` from a type import.** With `import type { ReactNode } from 'react'` in the root file, the added `Fragment` was erased and the app crashed at start.
- **The home link for a new screen copies only links that are safe to copy.** A link inside a condition or a list, or one with its own `testID`, label or `onPress`, is no longer duplicated; a plain link is added at the end instead.
- **`init` writes config files that still load.** In `metro.config.js` it no longer adds the token route next to a `config` that only exists inside a function, and adds `path` and `fs` when the file only has `const { resolve } = require('path')`; both stopped Metro from starting. In `babel.config.js` the Swipe plugin goes before the Reanimated or Worklets plugin, which has to stay last. Added lines stay below `'use strict'` and use the file's line endings.
- **`doctor` and `init` accept a list of URL schemes.** `"scheme": ["shop", "shop-dev"]` in `app.json` was reported as missing.
- **The Babel plugin no longer breaks code that uses a component outside its own function.** `export default function Home() {}` followed by `Home.options = …` failed with `Home is not defined`, and `export default App` or `memo(Card)` above the function failed with `Cannot access 'App' before initialization`.
- **The Babel plugin wraps only components.** Expo Router API routes (`+api`), `+middleware` and `+html` files, async and generator functions, and default-exported hooks and utilities are left alone; they were wrapped as components and failed when called.
- **Type imports are not loaded at runtime.** For `import type { Item } from './types'` the plugin also added a runtime import, so a `.d.ts` file or a types-only package failed to resolve.
- **Hooks with a function type are counted.** `useRef<(value: string) => void>(null)` and `useState<(() => void) | null>(null)` were missing from the hook check, so a version that added or removed one was accepted and could crash the preview with a hook order error.
- **The diff `init` shows is a valid patch when the final newline changes.**
- **Closing the panel ends its Ask.** Tapping another component, turning Swipe off or opening Theme, Navigation or New screen while an Ask was running let its versions keep arriving, so a component that was no longer selected changed on screen with no strip to discard it. Closing the panel now stops the run, puts back versions and Style previews that were not kept, drops a link screenshot still loading instead of sending it, and turns off a microphone that was still recording.
- **A keep is not undone by the versions still arriving.** Tapping **Keep** before all four versions were in could switch the preview to a version that arrived a moment later while the tapped one was written, and a lost connection to the server after that replaced the kept card with an error. Late versions and stream errors no longer affect a version being kept. The dropped count now also keeps the versions that failed to render on the device.
- **A theme that fails to load is skipped.** In **Theme**, a version whose code threw was still offered as a version that changed nothing, and could be kept. It is now dropped with `One theme failed to load and was skipped.`
- **Style changes show while you drag.** When the server took longer than about 70 ms to answer, every new value discarded the preview before it, so nothing changed on screen until the finger stopped. One preview now runs at a time, each one is shown, and the last value follows. A preview still running when the panel closes or **Keep** is tapped no longer starts another one.
- **Style controls load after the server address changes.** If the address changed while the controls were loading, the panel showed the old address's error and did not try the new one.
- **Two previews at once no longer hang.** When a version and a Style preview, or an Ask and an Add component, were ready at the same moment, one of them was never rendered and its panel stayed on "Thinking". Versions are now checked one after another, and one that does not finish rendering within 5 seconds is dropped. A version that throws just after another was checked no longer brings up the red error screen.
- **The last tap wins.** Tapping two components quickly could select the first one, and a tap or a **New screen** request answered after Swipe was turned off still selected the component or opened the panel the next time Swipe was on.
- **No false pairing error.** When the app remounted after opening from a pairing link, Swipe tried the used one-time code again and showed `pairing failed` although the phone was paired.
- **Sliders follow the finger from the knob.** Starting a drag on the knob or the filled part of a Style or overlay opacity slider jumped the value towards the minimum.
- **Resizing one side changes only that side.** Dragging the right edge of a component less than 24 pt tall also set its height to 24, and dragging the bottom edge of one less than 40 pt wide set its width to 40.
- **A paired phone stays with its server.** When the paired server stopped answering while another one ran at `127.0.0.1:4318`, the address switched between the two many times a second. The panel now says the paired server cannot be reached and keeps trying it.
- **A refused Figma token no longer unpairs the phone.** Attaching a Figma link while `FIGMA_TOKEN` was expired or invalid made the app forget its pairing. It now only shows Figma's error.
- **Links that end in a bracket work.** A link such as `https://en.wikipedia.org/wiki/Card_(sport)` lost its last `)` and the wrong page was captured.
- **A picked theme colour shows in Style.** After choosing a colour token, the colour chip kept the old colour and the colour wheel opened with no colour at all. Both now show the token's colour.
- **Carousels stay where they are.** Selecting a component inside a horizontal list, or dragging the page over it, sent the list back to its first item and did not scroll the page. Swipe now scrolls the page around the list.
- **Try again works in Ask.** After a request failed, or came back with no usable version, the button did nothing because the text had already been cleared. It now sends the last request again, or the new text if some was typed.
- **The last image picked is the one attached.** In Ask, Add component and New screen, a Mobbin screen that was still loading replaced a photo or link picked after it, and in Ask a link screenshot replaced a photo in the same way.
- **Long sessions use less memory.** Ask remembers the 10 components used last instead of every one, and a conversation keeps the pictures of its last 4 messages. All message text stays, so follow-ups send the same context as before.
- **Long Ask conversations keep working.** After about 25 requests without closing the panel, every further one was refused with `history is too long (max 50 entries)`. The panel now sends the last 50 messages.
- **Tall forms fit on the screen.** The pill grew without a limit, so on a small phone, or with the keyboard open, the top of Add component or Style could end up off the screen. The open tool now scrolls once it is taller than the free space.
- **A model worker that dies no longer takes the server down or swallows a request.** Writing a prompt to a `claude` process that had just exited raised an unhandled `EPIPE` error that ended the Swipe server; now only that request fails. A worker that exits while waiting for work is replaced at once, instead of being given the next request, which then waited out the whole time limit.
- Accented letters, emoji and other non-English text in a model reply are no longer replaced by `�` when the reply arrives in pieces that split a character.
- Ctrl-C stops the server when a request is still waiting for a free model worker. The waiting request was never answered, so the shutdown waited for it forever.
- A size in an Ask follow-up is no longer read as a version number. `set the title size to 24` was built on version 2, and `1.5 line height` on version 1, instead of the version on screen; only a whole number that matches a version, as in `version 2, but warmer`, picks one.
- A clarifying question is shown when the model writes text around its JSON. The question was lost and four versions were made anyway, with `Here is my answer:` or the raw JSON as the plan line.
- A whole-app theme that loses a key is rejected for every way of exporting the theme object. Swipe checked the keys and colors of `export const theme = { … }` only, so a reply for `const theme = { … }; export default theme` or `export { theme }` could drop a color the app reads.
- With `--model apple`, a helper process that dies is started again before the next request. After a broken pipe every later request failed until the server was restarted, and after an exit while idle the next request was lost.
- A request no longer waits forever when `claude` cannot start (not installed, not signed in, or a rejected key). Once every model worker has failed to start three times and none has ever started, waiting and new requests fail with the reason and what to check, and Swipe keeps trying in the background, so it works again as soon as a worker starts.
- An Ask or Adjust version can no longer bring in a module the file does not already use through `require('x')`, `import('x')`, `import x = require('x')`, `export { y } from 'x'` or `export * from 'x'`. Only `import` lines were checked, so such a version could be kept and break the app.
- The server no longer rejects an edit for keeping a line the file already had: `import './global.css'` in Ask and Adjust, or `require('./photo.png')` in the parent component in Add component.
- A model reply that fences its code with `~~~` instead of backticks is read like any other. The fence line was taken as code, so the version failed to compile and was asked for again or dropped.
- **A web page can no longer drive the Swipe server on your Mac.** Without `--lan` or `--remote` the server has no token, so a page open in your browser could post to `127.0.0.1:4318` and change source files, or read them through DNS rebinding. Such requests now get `403`; the simulator, the Android emulator and a local web build work as before.
- **A paired device can no longer read secrets out of the project.** The Style preview route returned the content of any file in the app folder, including `.env` and the server's own `.swipe-token`, so a revoked device could have kept access. Requests may now only name JavaScript and TypeScript files.
- The `.swipe-token` file is readable only by you (mode 0600). It was readable by every user account on the Mac.
- **Remote mode: one malformed request can no longer stop the server.** A WebSocket request for the path `//` on the Metro address, with no credential, ended the whole Swipe process. It now gets `401`.
- Remote mode: the Metro address no longer forwards Metro's debugger routes, or its routes that open things on the Mac (`/json`, `/inspector/debug`, `/open-debugger`, `/open-url`, `/_expo/open`). Current Expo refuses these through a tunnel by itself; other Metro setups may not.
- Remote mode: after a WebSocket request that Metro did not accept, the proxy passed whatever came next straight to Metro, past its path checks, so blocked paths such as `/swipe-token` could be read with a valid link. It now answers `502` and closes.
- Adding a photo no longer writes it outside the project when the `assets` folder is a link to somewhere else. The request now gets `400`.
- Link screenshots also refuse private addresses written in other IPv6 forms (NAT64, 6to4, IPv4-compatible, site-local and multicast), which could reach the Mac or its network on some setups.
- A Figma link no longer hangs forever when Figma starts an answer and then stops sending it. It now times out like any other slow Figma call.
- `--pr` commits to the right file when the app is a folder inside a larger repository and is opened through a symlink. The keep was committed under the wrong path.
- Mobbin login no longer stops when something on the Mac sends its callback address a malformed request.
- The guide's production-guarded `babel.config.js` examples now load. They stopped Babel with "Caching has already been configured".
- The remote-mode guide matches the one-link hand-off the server prints, and the docs cover `new --model`, the refusal of web pages in default mode and `doctor`'s Nexus rules.

### Changed

- The server log shows when a version is asked for again and how that ended, so retries can be counted: `[swipe] redesign asked again (<direction>): <reason>`, then `[swipe] redesign retry accepted (<direction>)` or `[swipe] redesign retry dropped (<direction>): <reason>`, each with a timestamp. Add component, New screen, and Theme and Navigation log the same with `insert`, `screen` and `app`. The existing `candidate dropped` line is unchanged.

## [0.10.0] - 2026-12-23

### Added

- **Open UI in New screen.** The New screen form gains the **Open UI** icon (`screen-openui-toggle`) from Add component: it opens the same inline search, and picking a snippet shows a removable chip `Open UI: <title> — <app>` (`screen-selection-chip`, `screen-selection-remove`) and fills the description only when it is empty or still holds an earlier pick's text, so typed text is never replaced. The app sends only `openUi: { id }` with `POST /generate/screen`, which validates the id as `/insert` does and answers `400 unknown Open UI snippet` for a snippet that is not in the catalog, `502` when GitHub fails and `504` on a timeout. The server adds the snippet's attribution line, description, `DESIGN.md` guide and Swift source to the Expo Router and React Navigation screen prompts as reference data, with a rule to use the pattern only for the screen's layout, interaction and motion and not to copy its branding, copy, logos or exact visuals; all other New screen rules are unchanged. The snippet's largest image is attached only when the request has no image of its own, so a **Photo**, **Link** or **Inspiration** image wins. Covered by unit and route tests; not yet run on a simulator or phone.
- **Open UI in Ask.** The Ask input row gains an **Open UI** icon (`mode-openui`, label `Open UI reference`) that opens the same Open UI search as Add component. Picking a snippet shows a chip reading `Open UI: <title> — <app>` (`openui-chip`) with a remove button (`openui-remove`, label `Remove Open UI reference`). Every request sent while the chip is shown, follow-ups included, carries `openUi: { id }` with `POST /redesign`; removing the chip leaves the field out. The server resolves the snippet as `/insert` does and answers the same way when it cannot (`400` `unknown Open UI snippet`, `502` when GitHub fails, `504` on a timeout). The plan prompt gets the attribution line and the snippet's summary; the version prompts also get its `DESIGN.md` guide and Swift source, all marked as reference data, with a rule to apply the pattern's layout, hierarchy, interaction and motion to the existing component without copying its branding, copy, logos or exact visuals. The snippet's largest image is attached only when the request has no image of its own: a photo, link screenshot or Mobbin screen wins, and the snippet image is never written into the app by **Add**. The hook signature, export, allowed-import, history and versions rules are unchanged. `INPUT_MODES` gains `'OpenUi'`. Covered by unit and route tests; not yet run on a simulator or phone.

### Changed

- **A rejected version is asked for once more.** When a reply fails the version checks (for example a compile error such as `Duplicate declaration "useRef"`, an import the file does not allow, or different hooks), Swipe asks for that direction once more with the exact reason and the instruction to return the complete corrected file in the same format. A corrected reply becomes a version as usual and is not counted as dropped; a reply that fails again is dropped with its last reason. A request that fails or times out is not asked again, and neither is the plan call or a clarifying question. This applies to Ask, Add component, New screen, Theme and Navigation, and a direction that is asked again can take up to twice as long. Covered by tests; not yet measured on a live run.
- Theme and Navigation log dropped replies like the other flows: one timestamped `[swipe] app candidate dropped: <reason>` line per dropped version, with the last reason, instead of a line for every rejected reply.

## [0.9.0] - 2026-12-23

### Added

- **Placement and props in Add component.** Two optional controls above the file field: **Add at start** / **Add at end** chips choose whether the new component becomes the first or last child of the selected component's root element, and a **Props** field takes `name=value` lines (numbers, `true`/`false`, otherwise strings) that Swipe writes as literal attributes, as in `<PromoBanner label="Today" count={3} enabled />`. The model is asked to declare those props as optional with the given defaults. `POST /insert` accepts `placement` (`'start'` or `'end'`, default `'end'`) and `props` (at most 12 string, number or boolean values whose names are JavaScript identifiers other than `key`, `ref` and reserved words) and answers `400` otherwise. With neither set the request and the result are unchanged. New test IDs: `insert-placement-start`, `insert-placement-end`, `insert-props`, `insert-props-error`.
- **Reference images in Add component and New screen.** Both panels gain the Ask composer's reference inputs under the description: **Photo** (the photo library, shown when the app passes `pickImage`), **Link** (a Chrome screenshot of a URL, or a Figma frame, through `POST /screenshot`) and **Inspiration** (Mobbin search, shown only when the server runs with `--mobbin`). A chip with a thumbnail shows the attached image (`Photo · <w>×<h>`, `Screenshot of <host>` or `Inspiration: <App> (Mobbin)`) and **×** removes it. The image goes with `POST /insert` or `POST /generate/screen` as `image`, with `referenceNotes` and `inspiration` when the source sends them; both routes already accepted these fields, and the New screen client now sends them. In Add component an image combines with an Open UI, Reusables or Luce pick, and replaces the Open UI snippet's own image. New test IDs: `insert-image`, `insert-url`, `insert-inspiration`, `insert-url-input`, `insert-url-send`, `insert-image-chip`, `insert-image-remove`, `insert-image-error`, and the same with `screen-`.
- **Ask remembers the conversation per component.** Closing the panel, selecting another component or switching tools no longer starts a fresh chat: reopening a component shows its last 20 messages, and a follow-up sends them with the last 4 versions as context, as it did before the panel closed. **More like this** repeats the last request after reopening. Earlier versions are not restored to the strip; they only go with the next request as context. The conversation lives in memory only and is cleared when Swipe is turned off or the app reloads; nothing is written to disk.

### Changed

- **Icon-first panels with a shorter hierarchy.** The overlay panels add less text over the app being edited. Add component and New screen use a one-line header with a close icon, put the description first, and make Send a single filled icon button; Add component's Open UI, Reusables and Luce toggles are three icon buttons in one row (search opens inline), placement is two icon chips (**Insert at start** / **Insert at end**), and **Props** and **File** sit behind an **Options** sliders icon (open by default only when either already has a value). The always-visible `Writes …` line is replaced by the File placeholder, and the New screen Expo Router note is hidden for Expo Router layouts and shown on its own for React Navigation layouts or behind **Options**. In Ask, App and the kept card, status and hint lines are shorter, the focus question reads `Take what from this image?` with **Match this** in the chip row, the image switch reads **Reference** / **Add**, the microphone hint shows only while recording, the Navigation note reads `Swiping resets screen state.`, and View diff, Done, Discard and Close are icon buttons. All test IDs and behaviour are unchanged; new icons `openui`, `reusables`, `luce`, `sliders`, `placement-start` and `placement-end`.
- The Add component prompt for an Open UI, Reusables or Luce reference now asks for one compact piece sized to a single row of the parent: a single row or a small control group, with no stacked cards or lists, no several groups or sections, no `FlatList`, `ScrollView` or `SectionList`, and no more than about 120 points tall at rest. On the simulator, an Open UI pick still came back as a multi-group list that made the parent row tall.

### Fixed

- New screen's **Keep** shows the kept card on a running Expo Router app. Writing the route file makes Expo Router rebuild its routes and remount the app, which closed the panel before the card with the link note and the **Open** button appeared. The card now comes back after the remount and stays until **Close** or **Open**.
- Add component names picked from Open UI, React Native Reusables and Luce keep the first 4 words of the title and at most 24 characters, so a long title such as `List Item Accordion Expand Interaction` becomes `ListItemAccordionExpand` instead of a 34-character name.
- A component adapted from an Open UI, Reusables or Luce reference is built as a compact piece that fits inside its parent, not as a full-screen demo that pushes the rest of the screen away.
- `new --prompt` now requires at least one component file under `src/components/` and asks the model to put each screen's repeated UI piece there, so a generated app always has a component to select. A reply without one is rejected and asked once more with that reason; a reply that still has none fails with the reason instead of writing an app with nothing to select.
- Generated screens always show a visible **Back** control at the top when the root layout hides the header. The New screen prompt detects `headerShown: false` in the layout itself and asks for a Pressable labelled **Back** (`router.back()`, otherwise `router.replace('/')`), never hidden when `router.canGoBack()` is false; the `new --prompt` rule says the same. Open UI picks whose name is already used in the parent now get the `Example` suffix, like Reusables and Luce picks.
- Link screenshots and Figma frame lookups no longer follow a redirect to a private, loopback or link-local address; a public page that embeds one fails as a whole instead of fetching it. See `SECURITY.md`.

## [0.8.0] - 2026-12-23

### Added

- `--model <name>` (or `SWIPE_MODEL`) picks the model that writes the versions, for the server, `doctor` and `new --prompt`. Any Claude Code model name works, including names from another provider or a local model set up through Claude Code's environment variables. Your own API key works the same way, and Swipe never reads or logs it.
- `--model apple` writes versions on the Mac with Apple's on-device model: free, private and without `claude`. It is experimental, slower, and only fits small components.

### Changed

- Fireworks Nexus is optional. With no `--model`, Swipe uses Nexus when it is connected and otherwise Haiku through your Claude Code login or API key. `doctor` no longer fails when Nexus is missing.
- The server prints the model it uses at startup, and the app's messages no longer name Nexus.

### Fixed

- A model worker that cannot start prints the reason once, such as a rejected key, and waits longer between tries instead of retrying silently every half second.
- `new --prompt` reports the reason a `claude` call failed instead of unrelated plugin warnings.

## [0.7.0] - 2026-12-22

### Added

- Mobbin inspiration, off by default. Start the server with `--mobbin` (or `SWIPE_MOBBIN=1`) and the Ask composer gains an **Inspiration** input (sparkles icon): search Mobbin's iOS or web screens, pick one, and it attaches as the reference image labelled `Inspiration: <App> (Mobbin)`. The prompts treat it as inspiration for layout, hierarchy and interaction patterns only, not for branding, copy, logos or exact visuals, and a Mobbin screen cannot be switched to **Add to component**. Needs a Mobbin account on a Pro, Team or Enterprise plan; no extra package is installed.
- `npx expo-swipe mobbin login|status|logout [--json]` connects, checks and disconnects the Mobbin account. `login` prints the sign-in URL as it opens the browser. The login is saved to `~/.swipe/mobbin.json` with mode 0600 (`SWIPE_MOBBIN_TOKEN_FILE` overrides the path) and is never sent to the app or a model prompt. `doctor --mobbin` checks that a login is saved, and the server prints the same fix at startup; `init` does not accept `--mobbin`.
- Server routes `POST /mobbin/search` and `POST /mobbin/image`, behind the existing token check. Searches use Mobbin's Standard Search only (0 AI credits, at most 6 results); Mobbin's 429 responses pass on `Retry-After`, and each request to Mobbin gives up after 30 seconds. Search text goes to Mobbin and its AI query-interpretation providers, as described in the docs.
- **Add component.** With a component selected, **Scope → Add component** takes a component name and a description, asks Nexus for four self-contained components (one named export, no props, imports limited to `react`, `react-native`, the parent file's imports and the design-token module), and previews each live inside the selected component. Swipe inserts `<Name />` as the last child of the selected component's root JSX element and adds the import itself; a parent with several returns, a conditional root or a non-JSX root is refused with a reason. The new file defaults to `src/components/<Name>.tsx` or `components/<Name>.tsx`, never under `app/`, and can be overridden. **Keep** writes the new file and the parent together with rollback and one combined diff, and answers `409` without writing if the parent changed or the new file appeared. New server route `POST /insert`.
- **New screen (Expo Router).** **Scope → Whole app → New screen** takes a route slug and a description, asks Nexus for four self-contained screens (default export, no props, imports limited to `react`, `react-native` and the root layout's package imports), and previews the chosen one full-screen inside Swipe with a fixed Keep/Discard strip. **Keep** writes `app/<route>.tsx` or `src/app/<route>.tsx` and answers `409` if that file appeared since generation. Apps without `app/_layout.tsx` or `src/app/_layout.tsx` get a clear `400` message and no file is written. New server route `POST /generate/screen`.
- New screen **Keep** links the new route from the home screen. Along with `app/<route>.tsx` it edits `app/index.tsx` (or `src/app/index.tsx`), read at Keep time: it copies an existing text `<Link>` with its style as the next sibling, or appends `<Link href="/<route>">` to the home root, and adds the `expo-router` `Link` import only when missing. Both files are written together with rollback, in one diff and one pull request commit. A home screen that cannot take a link (no `index.tsx`, a `Redirect`, `Text` or navigator root, a self-closing or conditional root, an existing link to the route, `Link` bound elsewhere) is skipped and the route file is still written. The Keep response gains `files` and `link: { file, ok, reason? }`, `POST /generate/screen` accepts `link: false`, and the kept card shows `Linked from app/index.tsx` or `Not linked: <reason>` with an **Open /<route>** button that navigates with the root layout's `expo-router` router.
- Add component refuses a parent whose root element renders no children (`Image`, `TextInput`, `Switch`, `Slider`, `ActivityIndicator`, `Button`, `FlatList`, `SectionList` and similar) instead of turning `<Image />` into an element with children; `<View />` and other containers still expand.
- Add component and New screen replies go through one shared validator (paths inside the project, file and size caps, compile, allowed imports, required export, parent export contract and hook signature), and share the `// file:` reply parser with Theme and Navigation. Add component and New screen are covered by unit and route tests and have not yet been checked on a simulator or phone.
- `npx expo-swipe new <dir> [--prompt <text>] [--no-install] [--dry-run] [--force]` creates a new app with Swipe already set up: a minimal Expo SDK 58 Expo Router app (`package.json` with `expo-swipe` as a dev dependency, `app.json` without icon or splash paths, `babel.config.js` with the Swipe Babel plugin, strict `tsconfig.json`, `.gitignore`, `app/_layout.tsx` with `SwipeProvider` behind `__DEV__`, a placeholder `app/index.tsx` and `src/theme.ts`). It runs `npm install` by default (`--no-install` skips it) and commits the scaffold to a new git repository, but not when the folder is inside an existing repository. It refuses a non-empty folder unless `--force`, which writes only the scaffold files and keeps everything else. `--dry-run` prints the planned files and commands and writes, runs and asks nothing. It does not start Metro or a simulator; it prints `cd <dir>`, `npx expo start --ios` and `npx expo-swipe` as next steps.
- `new --prompt <text>` sends the description to Nexus in a `claude` call and generates the first screens, theme and components. The reply is validated before anything is written: only `app/index.tsx`, other one-level `app/<route>.tsx` routes and files under `src/`; the scaffold's config files and `app/_layout.tsx` cannot be changed; every route must default-export a component; imports are limited to `react`, `react-native`, packages in `package.json` and relative paths inside the app; every file must parse and compile. Valid files are written together with rollback and committed as `feat: generate initial app`. A failed check writes nothing, names the file and reason and exits 1, leaving the scaffold intact.
- **Open UI in Add component.** A **Browse Open UI** toggle in Add component searches [Open UI](https://github.com/21ar/open-ui) (169 SwiftUI snippets on 2026-12-22) by title, app, category and tag. Picking one fills the name and an empty description without replacing typed text, shows a removable `Open UI: <title> — <app>` chip, and sends only `openUi: { id }` with `POST /insert`. The server adds the snippet's short description, `DESIGN.md` guide and Swift source to the prompt as data with an attribution line, and attaches its largest image as the reference image unless the request has its own, telling the model to use it for layout and motion only. Leaving the search box empty browses the first 24 snippets. Preview, **Keep** and **Discard** are unchanged. Always on, with no flag or account: snippets are fetched from `raw.githubusercontent.com` at run time and cached under `~/.swipe/openui/` (`SWIPE_OPENUI_CACHE_DIR` overrides the folder; 24 hour refresh, stale copy used when GitHub is unreachable). Open UI has no license file, so nothing from it is included in the package or written to the app. New route `POST /openui/search`; an unknown snippet answers `400` `unknown Open UI snippet`, GitHub failures `502` and timeouts `504`. Covered by unit and route tests with stubbed GitHub responses; not yet checked on a simulator or phone.
- **React Native Reusables in Add component.** A **Browse Reusables** toggle in Add component searches [React Native Reusables](https://github.com/founded-labs/react-native-reusables) (37 pickable items on 2026-12-22) by name, title and description, with a Components/Blocks filter. Picking one fills the name (with an `Example` suffix on collisions) and an empty description without replacing typed text, shows a removable `Reusables: <title> — <component|block>` chip, and sends only `reusables: { name }` with `POST /insert`. The server adds the source and up to 3 dependencies to the prompt as data with attribution and prepends a one-line MIT header to kept files; preview, Keep and Discard are unchanged. Always on, no flag or account; items are fetched from `raw.githubusercontent.com` at run time and cached under `~/.swipe/reusables/` (`SWIPE_REUSABLES_CACHE_DIR`; 24 hour refresh, stale fallback). New route `POST /reusables/search`. An unknown item answers `400 unknown React Native Reusables component`, both references answer `400 choose one reference: openUi or reusables`, GitHub failures answer `502` and timeouts `504`. Covered by unit and route tests with stubbed GitHub responses; not yet checked on a simulator or phone.
- **Luce in Add component.** A **Browse Luce** toggle in Add component searches [Luce](https://luceui.dev) (8 components on 2026-12-22) by name and description. Picking one fills the name (with an `Example` suffix on collisions) and the description when it is empty, never replacing typed text, and shows a removable `Luce: <name> — @luce-ui/<slug>` chip; the app sends only `luce: { slug }` with `POST /insert`. The server adds the component's prompt and `motion.md` to the prompt as data with an attribution line, drops candidates that load Reanimated or worklets, and prepends a one-line MIT header to kept files. Preview, **Keep** and **Discard** are unchanged. Always on, with no flag or account: content is fetched from `luceui.dev` at run time and cached under `~/.swipe/luce/` (`SWIPE_LUCE_CACHE_DIR` overrides the folder; 24 hour refresh, stale fallback). New route `POST /luce/search`. An unknown component answers `400 unknown Luce component`, more than one reference answers `400 choose one reference: openUi, reusables or luce`, Luce fetch failures answer 502 and timeouts 504. Covered by unit and route tests with stubbed responses; not yet checked on a simulator or phone.

### Fixed

- `new` now pins `react-dom` to `19.3.0`, the same version as `react`, and adds `react-native-web` `~0.21.4` (both as in Expo SDK 58's bundled module list). Expo Router's Radix dependencies need `react-dom` as a peer, so npm used to install the latest `react-dom`, which peers a newer `react`; the first `npm install` warned and left an invalid tree, and the next `npm install` (or adding any package) failed with `ERESOLVE`. The `web` script also needs `react-native-web`. Generated native code still may not import `react-dom` or `react-native-web`.
- `new --prompt` asks Nexus once more when the reply fails a check (unreadable reply, a path it may not write, or a failed validation), with the reason and the returned file paths in the new prompt, and prints the first reason. If both replies fail, it reports the last reason as before. A failed or timed-out `claude` call and a failed write are not retried. A reply without `app/index.tsx` now says which files it returned (`candidate must include app/index.tsx; the reply returned app/today.tsx, app/stats.tsx`), and the prompt says the first screen the user describes is `app/index.tsx`.
- The `new` scaffold layout wraps the app in `SafeAreaProvider` and hides the Stack header (`headerShown: false`), so routes no longer show raw titles such as `index`, a screen's own heading is no longer covered by the native header, and a route kept from **New screen** looks the same as its preview. Because the layout imports `react-native-safe-area-context`, New screens in a generated app may use it. The `new --prompt` and New screen prompts say not to import the deprecated `SafeAreaView` from `react-native`, and to draw a title and a back control guarded by `router.canGoBack()` when the layout hides the header.
- Multi-file replies (Theme, Navigation, Add component, New screen and `new --prompt`): a fence with an info string after the language, such as ```` ```tsx title="app/index.tsx" ```` or ```` ```tsx:app/index.tsx ````, is now read correctly instead of pairing the fences wrongly. A reply with several fenced blocks and no `// file:` markers is now dropped with the reason `reply has <n> code blocks but no "// file: <path>" markers` instead of silently keeping one block; a single unmarked block still goes to the default file.
- Ask now prints `[swipe] redesign candidate dropped: <reason>` in the server terminal for each dropped version, as Add component and New screen already did.
- Design tokens: a theme module that exports a named object and also re-exports it as default (`export const theme = { ... }; export default theme;`, the shape `expo-swipe new` scaffolds) is now read through its default export. Components that `import theme from '../theme'` and versions that use `theme.*` are no longer dropped as `unknown token: tokens.*`, and a default import from a theme module with no default export is no longer treated as a token binding.

## [0.6.2] - 2026-12-21

### Security

- Failed-authentication lockout: `CF-Connecting-IP` is now trusted only in remote mode and only when the socket peer is loopback (the local `cloudflared` connector). In `--lan` and from any other peer the socket address is used, so rotating the header can no longer bypass the per-address lockout. Rate limits, lockout duration and `401` responses are unchanged.
- Remote mode: `SECURITY.md` and `docs/HANDOFF.md` now state plainly that the hand-off link is the pairing secret until it is redeemed or expires: while unredeemed, its Metro credential loads a bundle whose bootstrap carries the single-use pairing code, so anyone with the link can pair one device. The code is single use, later bundle fetches after redemption carry no code, and the link and code expire after 10 minutes.

### Fixed

- `doctor` now resolves every preset and plugin named by the Babel config from the app folder the way Babel does, and fails when one cannot be resolved (for example a bare `babel-preset-expo` in a fresh Expo app where the preset is nested under `expo`). `init` rewrites an existing unresolvable `babel-preset-expo` preset to resolve through `expo`, and refuses to write a config whose presets or plugins cannot be resolved.
- The Babel and Metro config checks now decide from the parsed AST instead of text matching, so a plugin or route name inside a comment or an unrelated string no longer produces a false pass.
- `doctor`'s package check compares the version installed in the app's `node_modules` with the version `package.json` expects (and with the running CLI when it differs) instead of comparing the CLI with itself when run through local `npx`, and its detail line names what is compared.
- `doctor`'s Metro check now confirms Metro answers its `/status` route and reports `something else is listening on <port>` for a non-Metro process on the port.
- The version export contract now recognises `export { Card as default }` as a default export, rejects a version that drops an `export namespace` or `export declare` declaration, and rejects a default export whose local identifier is not a component. A default export that is an imported or otherwise unresolvable identifier is accepted because its shape cannot be checked statically, and so is a tagged template (`styled.View`) or a ternary or fallback with at least one possible component.
- Kept files are written through symlinks to their final target with the target's permissions kept and the link left in place. A dangling symlink that points outside the project root is refused before a Keep can write through it.
- `init --write` now says why it refused: the message names each file, says it is untracked or has uncommitted changes, and gives both ways forward (commit it, or pass `--force`).
- `check-pack` compares the whole packed file list, so a stale file outside `dist/` (for example in `bin/`) fails the check.
- `check-release-consistency` checks that the release line in `README.md` and `packages/swipe/README.md` names the manifest version as the newest release.
- Setup docs now state the requirements and install commands for `claude` and `nexus` in one place, say to run commands from the app folder, explain that quick setup and the manual steps are alternatives and how `init --write` handles untracked or changed files, and correct the status notes (the Expo Router template does not typecheck on its own before or after `init`).

## [0.6.1] - 2026-12-21

### Fixed

- Generated versions, Style/Adjust edits and Navigation layouts now keep the module contract of the file they replace. Before a version is offered it must keep the original export kind and name of the component (`export default` stays `export default`, a named export stays named), keep every other export of the file (types, constants, helper components) with the same name and kind, and parse as a whole file. A version that would change the contract is dropped and counted like any other invalid version, so Keep can no longer write a file that breaks the files importing it (for example `export default function App()` turning into `export function App()`).
- The version, Adjust and Navigation prompts now ask for the original export kind and list the other exports the file must keep.
- Every single-file write path (component Keep, Style/Adjust Keep, Delete, and the image attached to a Keep) writes through a temp file in the same folder and renames it into place, so a crash mid-write leaves the original file intact instead of truncated.

## [0.6.0] - 2026-12-21

### Added

- `npx expo-swipe doctor`: read-only setup check with one line per check (`PASS`/`FAIL`/`N/A`/`UNKNOWN` with reason), exact fixes, `--json`, and exit code 0 only when every applicable check passes. Local checks cover the installed package version against the CLI, Babel plugin, `SwipeProvider` behind `__DEV__` and the right entry (`expo-swipe/expo` only when `expo-ai` is installed), git repository, `claude` on PATH and `nexus claude status` (reports only Connection/Provider/Model, never keys or tokens). `--lan` adds the Metro `/swipe-token` route and `.swipe-token` in `.gitignore`; `--remote` adds URL scheme, `expo-dev-client`, `cloudflared` and Metro reachability; `--pr` adds `gh` sign-in and a reachable git remote. Checks are pure functions over injected file and command readers.
- `npx expo-swipe init`: dry-run by default with unified diffs; `--write` applies AST-based edits that preserve formatting and then runs doctor. Creates or edits `babel.config.js`/`.cjs`, wraps the root component (`src/app/_layout.tsx`, `app/_layout.tsx` or `App.tsx`) in `<SwipeProvider>` behind `__DEV__`, chooses the main entry when `expo-ai` is absent, and with `--lan`/`--remote`/`--pr` adds the Metro token route (Expo and bare `mergeConfig` shapes), `.gitignore`, `app.json` `expo.scheme`, and prints install/auth commands. Never installs packages, runs a package manager, edits native folders, stages or commits; refuses dirty target files unless `--force`; idempotent; leaves unsupported shapes untouched with manual steps.
- Server startup prints the same one-line fix as `doctor` when a required piece for `--lan`, `--remote` or `--pr` is missing.

### Changed

- `docs/USING-IN-YOUR-APP.md` leads with `init` and `doctor`; the manual steps remain as the reference.
- The example app renders `SwipeProvider` behind `__DEV__` (`const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;`).

## [0.5.1] - 2026-12-21

### Security

- Remote mode: the Metro proxy's `/swipe-token` block compared the raw path, so an encoded form such as `/swipe%2Dtoken` (or a double-encoded one) could reach Metro's token route through the tunnel and return the Swipe server token to anyone holding a hand-off link. Path segments are now decoded repeatedly before the check. Affects 0.5.0 with `--remote` when the app's `metro.config.js` has the `/swipe-token` route; upgrade to 0.5.1.
- Remote mode: revoking a device, revoking all devices, a link expiring, or replacing an unredeemed link now closes that credential's open Metro WebSocket connections. In 0.5.0 an already-open Fast Refresh connection stayed open after revocation.

## [0.5.0] - 2026-12-20

### Added

- One-link remote hand-off: with `--remote` and Metro running, Swipe tunnels the Swipe server and a credential-protected Metro proxy through two `cloudflared` quick tunnels and prints one link and QR code (`<scheme>://?__expo_url=<encoded Metro tunnel URL>`) that opens a development build at the tunnelled bundle and pairs it with the Swipe server in the same step. If Metro is not running it prints one line and continues with the Swipe server only. The existing pairing link still works.
- Metro proxy (`metroProxy.ts`): requires a 192-bit session credential in the `/m/<credential>/` path on every HTTP request and WebSocket upgrade, rejects unauthenticated requests with `401` and per-address lockout, blocks `/swipe-token`, rejects path traversal, caps request bodies (1 MiB) and transformed bundles (128 MiB), forwards Fast Refresh and rewrites bundle/asset/HMR URLs for the credential path (including `multipart/mixed` dev-launcher bundles). Never logs credentials.
- Persistent pairing: the paired server address, device credential, label and expiry are stored on the device via `expo-file-system` when its native module is detected at runtime (in-memory with one warning line otherwise), scoped to the server address, expire after 24 hours, and are cleared when the server answers `401`.
- Multiple devices per session: each pairing gets its own 24-hour credential, label and Metro credential; the server logs `[swipe] paired a device: N (label)`; `--device-label` / `SWIPE_DEVICE_LABEL` names the first device, otherwise generated `device-N`; `--pr` records the label in the commit (`Swipe-Device:`) and pull request body (`Device:` and per-keep `device:`).
- Terminal keys in remote mode: `p` prints a new link for another device, `1`–`9` revokes that device and `r` revokes all devices and outstanding links without restarting.
- CLI flags `--metro-port <n>` (`SWIPE_METRO_PORT`, default 8081) and `--device-label <name>` (`SWIPE_DEVICE_LABEL`).

### Changed

- Remote mode starts two tunnels and stops both, the proxy, the server and the pool on shutdown.
- The Metro proxy uses a separate lockout counter for requests without the `/m/` prefix so development-build root probes (`/message`, `/inspector/*`) cannot lock a device out of its own bundle path.
- `SECURITY.md` documents the widened threat model: the Metro credential is in the URL path (visible to Cloudflare's edge and anyone with the link) and grants Metro read and Fast Refresh only; the development build's native dev-menu/inspector root sockets are rejected through the tunnel.
- `docs/HANDOFF.md` "From anywhere" rewritten around one command and one link; README, package README, `docs/USING-IN-YOUR-APP.md` and `PHONE-TESTS.md` updated.

## [0.4.0] - 2026-12-20

### Added

- Remote mode: `--remote` (or `SWIPE_REMOTE=1`) keeps the server on `127.0.0.1`, detects and starts a `cloudflared` quick tunnel through one injectable runner, and prints a warning, the public address, a pairing link and a QR code. If `cloudflared` is missing it prints one line and leaves the local server running.
- Pairing: a single-use, 10-minute pairing code (128-bit, stored hashed) travels in the URL fragment of the app's custom-scheme link; the app exchanges it at `POST /pair/exchange` in a JSON body for the token, never putting the token in a URL. `--pair-scheme` / `SWIPE_PAIR_SCHEME` overrides the scheme read from `app.json`.
- Client pairing: reads pairing links through `Linking` (initial URL and URL events), stores the server URL and token in a module-level store, shows a small `Paired with Swipe at <host>` confirmation, and uses the paired token for every request.
- Stopping the server (`SIGINT`/`SIGTERM`) stops the tunnel and closes the server and pool.
- [SECURITY.md](SECURITY.md) with the threat model and reporting instructions.

### Changed (security hardening, also applies to `--lan`)

- The token (192 bits from a CSPRNG) is compared in constant time; missing and wrong tokens get the same `401` response; the token is printed once at startup and never logged.
- Failed token attempts are rate limited per client address with a brief lockout (`429` and `Retry-After`); pairing exchanges are rate limited too.
- Every request path is validated against the app root after resolving symlinks (realpath), including re-validation at keep time; traversal and symlink escapes are rejected on every route.
- Request body caps (JSON 8 MB, pairing 4 KB, audio 10 MB, images 4 MB) return `413`, and request text, history, versions, base source and adjust changes are length-capped.
- `GET /healthz` is the only unauthenticated status check and returns `{"ok":true}`; `GET /health` still requires the token.

## [0.3.0] - 2026-12-20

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
