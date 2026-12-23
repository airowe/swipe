# Phone tests still to run

The steps below match the floating pill menu (Ask, Style, Scope, More) with direct
manipulation on the selected component, the app-level Theme and Navigation mode,
and the optional on-device jobs. They were verified on the iPhone 18 Pro simulator
(iOS 27.2) in Expo Go, not yet on a physical phone; the earlier pull-up sheet
walkthrough was run on a real iPhone (iPhone 16 Pro, iOS 27.3, Expo Go, LAN mode)
on 2026-12-18 and the steps below still need a physical-phone pass.

## Setup

1. On the Mac, run `npm run server:phone` (LAN mode) and `npx expo start --lan` in `example/`, on a Wi-Fi network you trust. Run `npx expo-swipe doctor --root example --lan` first and fix any failures (or use `npx expo-swipe init --root example --lan --write`).
2. Open the project in Expo Go on the phone (scan the QR code) and wait for **Swipe Shop** to load.
3. Tap the round Swipe button at the bottom right (Swipe off), tap a product card, and confirm a dark pill appears just above the tab bar with a short grab bar at its top edge, four icons (Ask, Style, Scope, More), a tag reading `ProductCard x3` with a bin icon on the selection outline, eight resize handles on the card, and dashed outlines on the other product cards.
## Chat

4. Tap **Ask**, type `make it plain and cramped` and tap the send arrow. Confirm a one-line plan appears, the pill collapses to its toolbar above the fixed-height strip, and the strip shows the arrows, `4 of 4 · <version name>`, `first in X.Xs`, and icon buttons for More like this, Discard and Keep.
5. Tap **Ask** again, type `like 2 but darker` and send. Confirm the plan mentions version 2 and the versions are darker.
6. Type a genuinely unclear request (for example `do something nice`) and confirm the agent replies with one question instead of four versions; the pill stays open.
7. Swipe left or right anywhere on the strip (or use the arrows) to move through versions; tap the check mark (Keep) and confirm the diff is not shown — the screen shows **Kept** `src/components/ProductCard.tsx` with **View diff** and **Done**. Tap **View diff** to open the diff on demand, **Close** to go back, and **Done** to dismiss; confirm `example/src/components/ProductCard.tsx` was written, then restore the file (`git checkout example/src/components/ProductCard.tsx`).
## Image attach and design overlay

8. Tap **Ask**, then the photo icon, allow photo-library access, and pick an image. If the image's shape is within 25% of the card's, confirm the thumbnail appears inside the text box, the overlay is drawn over the selected card fitted to its width and does not spill onto other cards, with the hide/show overlay icon, the opacity slider, **Match this** and the remove-image icon. If the image is a different shape, confirm no overlay is drawn and the pill asks `Take what from this image?` with **Colors**, **Layout**, **Typography**, **Everything** and **Match this** in the same chip row.
9. With the overlay offered, drag the opacity slider and confirm the percentage and overlay opacity change; tap **Hide overlay** and **Show overlay** and confirm the overlay hides and returns.
10. Tap **Ask**, then the camera icon, allow camera access, take a photo, and confirm it attaches and shows as the reference image (overlay when the shape is close, the four choices when it is not).
11. If the four choices are shown, pick one (for example **Colors**) and confirm **Match this** becomes enabled. Tap **Match this**. Confirm the plan mentions the reference image and four versions appear while the overlay stays visible for comparison; when a choice was picked, confirm the chat shows it sent with the request (for example `Take the colors from the reference image. Match this reference image`).
12. Remove the image with the close icon on the attached image row and confirm the overlay or four-choice question disappears.

## Voice

13. Tap **Ask**, then the microphone icon, tap the record icon, allow microphone access, say `make the card warmer and add a soft shadow`, then tap it again to stop. Confirm the mode switches to **Type** with the transcript in the chat box within a few seconds, editable, and **Send** becomes enabled.
14. Confirm the Mac server logs `[swipe] whisper: transcribe=...ms model=...` for the request, and note the time shown in the panel (`Transcribed in X.Xs`).
15. Record a short silent clip with the microphone icon and confirm the panel says **No speech detected — try again.** and the text box is not filled (the microphone input stays selected).
16. Stop the server, restart it with `SWIPE_WHISPER_CLI=/nonexistent npm run server:phone`, record and stop with the microphone icon, and confirm the panel shows the clear `whisper-cli` missing message. Restart normally afterwards.

## Links

17. Tap **Ask**, then the link icon, paste `https://example.com` in the link box and tap **Send**. Confirm a screenshot attaches as the reference image (overlay when its shape is within 25% of the card's, the four choices otherwise), and the panel says `Screenshot attached — add a message or tap Match this`.
18. If the four choices are shown, pick one; tap **Match this** and confirm the plan or question mentions the image.
19. In **Type** mode paste `make the card match the style of https://tailwindcss.com` and tap **Send** (or use **Link** mode). Confirm the screenshot attaches and the request is sent with it.
20. With the link icon selected paste `http://192.168.1.1` and tap **Send**; confirm **Local and private addresses are not allowed.** Paste `ftp://example.com` and tap **Send** and confirm **Only http:// and https:// links are supported.**
21. Restart the server with `SWIPE_CHROME_PATH=/nonexistent npm run server:phone` (or rename Chrome), paste `https://example.com`, and confirm the clear Google Chrome missing message. Restart normally afterwards.

## Timings with an image attached

22. With an image attached, run 5 requests (one **Send** plus four **More like this** taps) on ProductCard. Record **first in X.Xs** from the strip for each, and note the model for every Nexus call from the Mac server log (`[swipe] nexus <label>: ... model=<model>`). Add the table to the README.

## Pill menu, direct manipulation and Style

Verified on the iPhone 18 Pro simulator; not yet run on a physical phone.

23. With a product card selected, confirm the pill toolbar is one row (Ask sparkle, Style palette, Scope layers, More dots) and the selection tag reads `ProductCard x3` with a bin icon; other cards have dashed outlines. Tap the active tool again to close its panel; drag the grab bar (or the background between buttons) to move the pill between the bottom and top docks; swipe it horizontally to collapse it to the edge bubble.
24. Tap **Ask**. Confirm the composer opens with the text box, a five-icon input bar (keyboard, microphone, photo, camera, link) and one row of suggestion chips while the box is empty, and the keyboard shows. Tap a chip and confirm it fills the box and the chips hide.
25. Tap the photo icon, pick a photo, and confirm a thumbnail appears inside the text box and a two-way switch shows **Reference** / **Add**. With **Reference**, confirm the overlay or the four shape choices appear as before. With **Add**, type `put it at the top` and send; confirm four versions come back with the photo placed in the card; tap Keep, confirm `example/assets/swipe-image-*.jpg` exists and `ProductCard.tsx` contains `require('../../assets/swipe-image-...jpg')`; restore `ProductCard.tsx` and delete the new asset. Tap the camera icon and confirm the camera opens (cancel on the simulator); tap the microphone icon and confirm the record row appears; tap the link icon and confirm the box says `Paste a link…`.
26. Tap **Style**. Confirm the property strip (fill, text, border, radius, shadow) and a single row of swatches. Tap a swatch and confirm the colour wheel and brightness slider open; drag the wheel and confirm the card changes live and the wheel closes on release. Tap **Border**, tap the slider and confirm the card border width changes; tap the shadow property and toggle it. Confirm the undo / discard / keep row appears once something changed. Tap Keep and confirm the diff shows the new values; restore `ProductCard.tsx`.
27. Drag a corner handle and an edge handle on the selection outline and confirm the card resizes live and the handles stay on the outline. Drag a part of the card (for example the price row) up to the top and confirm the insertion line shows while dragging and the children reorder on release. Confirm the undo / discard / keep row appears in the pill and Undo restores the card.
28. Tap the bin on the selection tag. Confirm the card fades to a dashed ghost and the pill shows a red bin, undo and keep row. Tap undo and confirm the card returns. Tap the bin again and keep; confirm **Kept** `src/screens/ShopScreen.tsx` appears and the product cards disappear (the list renders `null`); restore with `git checkout example/src/screens/ShopScreen.tsx`.
29. Tap **Scope** and confirm the row shows `All 3` and a Whole app button; tap it and confirm the Theme and Navigation icons appear and work as in the steps below. Tap **More** and confirm the row shows Move to top, Move to bottom, Collapse menu, Hide menu and Swipe off (the last turns Swipe off).
30. With a Style change previewed, tap **Ask** and confirm the card returns to its original look. Confirm docking the pill or collapsing it to the bubble keeps a live change, and tapping the bubble brings the pill back with the change still applied.

## App-level mode: Theme and Navigation

The app-level UI below was verified on the iPhone 18 Pro simulator; it has not
yet been run on a physical phone. The example app now has a theme file
(`example/src/theme.ts`), a root layout (`example/src/RootLayout.tsx`) using
React Navigation bottom tabs, and an About screen. The baseline root layout
imports every installed navigator (bottom tabs, drawer, native stack) and
`SafeAreaProvider` so the generated alternatives can use them.

33. With a component selected, tap **Scope** then the **Whole app** icon; confirm the **Theme** and **Navigation** icons appear. With Swipe on and no component selected, confirm the single floating control is the round Swipe bubble (tap it to turn Swipe off; the separate App button next to the old Swipe on/off button is gone).
34. Tap **Theme**. Confirm the panel shows `Theme`, `Asking Nexus for four themes…`, then the fixed strip with four themes (for example `4 of 4 · Bold and vivid`) and the app recolors live: screen background, header and tab bar, gift note, total bar, tags and the About screen change; the product cards keep their own white styling. Swipe anywhere on the strip or use the arrows; confirm the label shows `N of 4 · <direction>` and the app recolors for each theme. Confirm the status bar switches to light text on dark themes.
35. Tap **Keep**. Confirm the diff is not shown, **Kept** `src/theme.ts` appears with **View diff** and **Done**, **View diff** shows only the theme file, and `example/src/theme.ts` contains the new colors. Tap **Close**, then **Done**, and restore the file (`git checkout example/src/theme.ts`).
36. Tap **Scope → Whole app → Theme** again, swipe to a different theme and tap **Discard**. Confirm the app returns to the original colors, the panel closes and `example/src/theme.ts` was not written.
37. Tap **Scope → Whole app → Navigation**. Confirm the panel shows `Navigation`, the note `Swiping resets screen state.` (shown until the first layout arrives), and four layouts stream in (Bottom tabs, Drawer menu, Stack with header menu, Tabs with header menu). Swipe the strip and confirm each layout renders with working navigation: bottom tabs, a drawer opened by ☰, a stack with a header menu button, and tabs with a header menu. Confirm headers sit below the status bar.
38. On **Drawer menu**, open ☰, go to **About**, tap the counter a couple of times, then switch to another layout on the strip. Confirm the navigator changes and screen state resets (the Shop screen is shown; going back to About shows `Tapped 0 times`).
39. Tap **Keep** on a layout. Confirm **Kept** `src/RootLayout.tsx` appears with **View diff** and **Done**, the diff shows the layout file, and `example/src/RootLayout.tsx` contains the new layout. Tap **Close**, **Done**, and restore the file (`git checkout example/src/RootLayout.tsx`).
40. Tap **Scope → Whole app → Navigation** again and tap **Discard**. Confirm the original bottom-tabs layout returns, the panel closes and `example/src/RootLayout.tsx` is unchanged.
41. Tap a product card and open **Style → fill**; confirm the swatches are still literal (`Background #FFFFFF`, `Text #111827`, …) and Style still works alongside the new navigation.
42. Multi-file candidates (for example a second file marked with `// file: <relative path>` in the reply) are covered by server tests, not by the demo prompts: Keep writes every file all-or-nothing with one combined diff, and refuses with 409 without writing anything if any target file changed since the versions were made.

## On-device models (optional)

Real iPhone, Expo Go (not yet run on a physical phone; run on the iPhone 18 Pro simulator, iOS 27.2, where Expo Go 58.0.9 ships the ExpoAI module):

43. Run `npm run server:phone` and `npx expo start` in `example/`, open the project in Expo Go, tap **Swipe** and tap a product card. Confirm three short request chips appear above the Type box within 5 seconds of selecting the component (about 2 s on the simulator) and no error appears.
44. Tap one chip. Confirm it fills the Type box, the chips hide, and **Send** sends it. Confirm the plan, four versions and the strip still come from Nexus as before and swiping works; tap **Discard**.
45. Tap **Ask**, choose the microphone icon, record a messy request such as `um so make the card warmer and uh add a soft shadow please`, and stop. Confirm the transcript appears in the Type box, the transcription notice still appears, and the box then updates to a cleaned-up request if you have not edited it. Confirm the app does not error.
46. If this fails (no chips, slow or wrong cleanup, or errors): set `onDevice={false}` on `<SwipeProvider>` in `example/App.tsx` and reload. Confirm the app behaves as before — no chips, the transcript fills the Type box unchanged, no errors — then revert the change.

Development build path (optional) — Apple Intelligence iPhone, iOS 26 or later, with the system model enabled and ready:

47. In `example/`, build and install a development build on the phone (`npx expo run:ios --device`, or an EAS development build). Run `npm run server:phone` and `npx expo start --dev-client` on the same Wi-Fi and open the dev build.
48. Repeat steps 43–45 in the dev build.
49. On a device where the model is unavailable (for example an iPhone without Apple Intelligence, or with the model still downloading), open the app and confirm the fallback: the app loads, no chips appear, the transcript fills the Type box unchanged, and there are no errors or extra UI.


## Movable menu: dock, collapse, hide

Steps 50–59 cover the movable pill menu. They were verified on the iPhone 18 Pro simulator (iOS 27.2) in Expo Go; a physical-phone pass is pending.

50. With a product card selected and the pill docked at the bottom, drag the grab bar at the pill's top edge slowly upward and release near the top. Confirm the pill follows the finger while dragging and snaps below the status bar (top dock). Drag it back down and confirm it snaps above the tab bar. Repeat using a drag that starts on the pill's background between two toolbar buttons; confirm drags that start on a toolbar button, a slider, the text box or the version strip do not move the pill.
51. In the top dock, tap **Ask**, **Style** and **Scope** and confirm their rows open downward below the toolbar; tap **Ask** and confirm the keyboard appears while the pill stays at the top. In the bottom dock, tap **Ask** and confirm the pill sits on the keyboard as before. Run a request in the top dock and confirm the version strip sits below the pill at the top and still swipes left and right; tap **Keep** and confirm the file is written and the app keeps running.
52. With the pill docked, swipe horizontally from the grab bar (or the background between buttons) toward the left edge and release after a short swipe; confirm the pill collapses to a round orange bubble with the Swipe mark on the left edge at the pill's height. Repeat toward the right edge. Also tap **More → Collapse menu** and confirm the bubble appears on the last side at the pill's height.
53. Drag the bubble anywhere on screen and release; confirm it follows the finger and snaps to the nearest left or right edge, keeping its vertical position within the safe area (try releasing near the top and near the bottom). Tap the bubble and confirm the pill expands at its last dock.
54. Flick the bubble quickly toward a side edge (or swipe the pill far or fast toward an edge, or tap **More → Hide menu**) and confirm only a slim orange tab remains on that edge at the same height; the selection outline and tag are gone, the app underneath receives touches, and Swipe is still on (restore the tab to check). Tap the tab and confirm the bubble or pill it was hidden from returns. Hide again and swipe the tab inward; confirm it returns the same way.
55. With Swipe on and no component selected, confirm the single floating control is the round bubble (no separate App or Swipe on/off button). Tap it and confirm Swipe turns off and the round button turns Swipe on again; drag it and confirm it snaps to the nearest edge; flick it to hide and restore it from the tab.
56. Dock at the bottom, select a card low in the list (for example Speckled Stoneware Mug), open **Ask** so the keyboard shows and confirm the list scrolls the card clear of the pill when the list has room to move. Dock at the top, select the first card, open **Ask** and confirm the list scrolls it below the panel when it can. Confirm the menu does not switch docks on its own when it covers the selection.
57. Collapse to the bubble, expand, dock at the top, then use the keyboard-only controls: **More → Move to bottom**, **More → Move to top**, **More → Collapse menu**, **More → Hide menu**; confirm each works without a gesture. Check the grab handle, bubble and edge tab each read a label (`Move Swipe menu`, `Expand Swipe menu` / `Swipe on`, `Show Swipe menu`) and have a 44 pt touch target.
58. Turn on the system Reduce Motion setting and repeat docking, collapsing and expanding; confirm the pill and bubble jump to their targets without springing, then turn Reduce Motion off.
59. With the menu moved, collapsed or hidden, repeat the earlier direct-manipulation checks (resize handles, reorder drag, delete preview, Style sliders and colour wheel, strip swipe, drag-to-scroll through the overlay) and confirm nothing regressed; reload the app (Fast Refresh) with a selection and a collapsed/hidden menu and confirm the dock, bubble side/height and hidden state are remembered for the session.

## Figma links

Steps 60–63 cover pasting a Figma frame link in **Ask** → link. They were verified on the iPhone 18 Pro simulator (iOS 27.2) in Expo Go against the example app and a public Figma community file frame (`DataTalks.Club-event-banners`, node `3389:164`); a physical-phone pass is pending.

60. With no `FIGMA_TOKEN` in the server's environment, start the server (`npm run server`), open **Ask** → link, paste a Figma frame link (right-click a frame in Figma → **Copy link to selection**) and send it. Confirm one line appears: `Figma links need a Figma access token on the Mac running the Swipe server. Set FIGMA_TOKEN (or pass --figma-token-file <path> to npx expo-swipe).`; confirm the server log has no `[swipe] screenshot` line for figma.com and no sign-in wall is attached.
61. Start the server with `FIGMA_TOKEN` set (or `npx expo-swipe --figma-token-file <path>`), paste the same frame link and send it. Confirm the reference image attaches (no Chrome screenshot), the shape prompt appears if the frame's shape differs from the component, and the server logs `[swipe] figma: file=<key> node=<id> image=<ms>ms nodes=<ms>ms bytes=<bytes> dims=<w>x<h> notes=<chars>` with no token text.
62. Choose an option (for example **Everything**) and tap **Match this** (answer the plan's question if it asks one). Confirm four versions stream, swipe the strip and tap **Keep**. Confirm the kept file uses values from the frame (for example its background colour and font family) and the app keeps running; restore with `git checkout example/src/components/ProductCard.tsx`.
63. Paste an ordinary link such as `https://example.com` in **Ask** → link and send it. Confirm it still attaches through Chrome and the server logs `[swipe] screenshot: url=example.com …`. Paste a Figma file link with no `node-id` and confirm the message asks for a link to a specific frame.

## Design tokens

Steps 64–67 cover token-aware versions and Style edits. Verified on the iPhone 18 Pro simulator (iOS 27.2) in the example app (theme module `src/theme.ts`) and in a scratch app with only a W3C `tokens.json`; a physical-phone pass is pending.

64. In the example app, start the server (`npm run server`) and confirm the log line `[swipe] tokens: source=theme tokens=16 skipped=0`. Select a product card, ask for something like `Use the app theme: surface background, border, more padding and rounded corners`, wait for four versions and confirm the preview uses `theme.colors.*`, `theme.spacing.*` and `theme.radius.*` and that the source imports `{ theme } from '../theme'`. Tap **Keep**: confirm the diff uses those expressions (no matching raw hex or numbers), the file imports `theme`, the kept card reads `N of M values from your theme`, and the app keeps running. Restore with `git checkout example/src/components/ProductCard.tsx`.
65. With a product card selected, open **Style → fill** and confirm the app's named theme colours appear as swatches before the existing swatches and wheel. Tap a named swatch (for example `surfaceAlt`), confirm the preview updates and **Keep** writes the token expression (for example `backgroundColor: theme.colors.surfaceAlt,`) and adds the import if missing; confirm the kept card shows the token count. Restore the file.
66. In a scratch app with a `tokens.json` (W3C 2025.10 format) and no theme module, run `npx expo-swipe` and confirm the log line `[swipe] tokens: source=tokens tokens=N skipped=N`. Run a request and Keep; confirm the diff imports `tokens from '../tokens.json'` and uses `tokens.color.*`, `tokens.spacing.*`, `tokens.radius.*` where values match, with non-matching values left as literals.
67. Remove the token file and restart the server; confirm `[swipe] tokens: source=none tokens=0 skipped=0`, versions use literals only, and the kept card has no `values from your theme` line.

## Pull request mode and hand-off

These steps cover handing a build to a designer and collecting their keeps in a pull request. The simulator part below was verified on the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9) with a scratch app, a local bare remote and a fake `gh`; the physical-phone development build and a real GitHub pull request are not yet run.

68. In a scratch app with its own git repository, a remote (`origin` pointing at a bare repository) and a checked-out branch, start the server with `--pr` (and a fake or real `gh` on `PATH`). Confirm one line at start: `[swipe] pull request mode on: base=<branch> branch=swipe/<date>-<id>`. Start it with `--pr` in a folder that is not a git repository and confirm `[swipe] pull request mode is off: the app folder is not inside a git repository` and that the server still starts.
69. With an unrelated tracked file modified and another file staged in the app repository, select a component, send a request, keep a version and confirm the Kept card shows `Added to pull request #12` (or the real PR number) under the token line. Tap Done, make a Style edit (for example Style → border → border width slider), keep it and confirm the Kept card shows the same pull request line.
70. On the remote, confirm the session branch exists with two commits, one per keep, and each commit touches only the file Swipe wrote. In the working folder confirm the kept changes are live, the checked-out branch and `HEAD` are unchanged, the staged file is still staged and the unrelated dirty file is untouched.
71. Modify the component file by hand (uncommitted), run another keep and confirm the Kept card reports that the commit was skipped because the file already had uncommitted changes, while the local keep still succeeds and no new commit appears on the session branch.
72. With `--pr` off (the default), repeat a keep in the example app and confirm the Kept card has no pull request line and the server log has no pull request mode line.

On a real iPhone (not yet run):

73. In the app, `npx expo install expo-dev-client`, add `expo-swipe`, the Babel plugin and `<SwipeProvider>` (behind `__DEV__`), then build a development build for a plugged-in iPhone with `npx expo run:ios --device` (or `eas build --platform ios --profile development` with an Expo account and paid Apple Developer account; or an internal-distribution profile after `eas device:create`). Install it on the designer's iPhone and enable Developer Mode.
74. On the Mac run `npx expo start --lan` and `npx expo-swipe --lan --pr` (with the `/swipe-token` route in `metro.config.js` and `.swipe-token` gitignored). Connect the designer's iPhone to the same Wi-Fi, open the project in the development build (scan the QR code or use the launcher) and confirm Swipe selects components and generates versions.
75. From the phone, keep one generated version and one Style edit; confirm both Kept cards show the pull request line, the session branch on the remote has two commits with only Swipe's files, and the developer's branch, index and unrelated edits are unchanged. Confirm the pull request appears on GitHub with the component, request, style name, token count and both keeps.
76. Confirm a TestFlight or release build does not work (selection code stripped, no Metro) and that stopping Metro or the server on the Mac stops the phone from keeping changes, as described in the limits section of `docs/HANDOFF.md`.

## Remote hand-off and security hardening

Steps 77–82 cover remote mode and the hardened token. The simulator checks below were verified on the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9) with a scratch app outside the repo, a real `cloudflared` quick tunnel and a fake `gh`; a real phone/development build, Expo's Metro tunnel and a real GitHub pull request are not yet run.

77. Start the example app with the server flag off (`npm run server`) and keep a version: confirm behaviour is unchanged and no token is needed. Then start `npm run server:phone` and confirm `GET /health` without a token or with a wrong token returns `401 {"error":"unauthorized"}`, `GET /healthz` returns `{"ok":true}` without a token, `GET /health` with the token from `.swipe-token` returns `200`, and keeping a version in the simulator still works through the Metro `/swipe-token` route.
78. In a scratch app with `app.json` `expo.scheme` set, a git repository, a bare remote and a fake `gh`, run `npx expo-swipe --remote --pr`. Confirm the startup output includes the warning line, `[swipe] remote address: https://…trycloudflare.com`, a pairing link with the scheme and `#code=…`, a QR code, and the token printed once. Confirm the link does not contain the token.
79. From outside the tunnel (for example `curl` against the `trycloudflare.com` URL), confirm `GET /health` and `POST /adjust/inspect` without a token return `401`, and `GET /healthz` returns `{"ok":true}`. Confirm no token appears in the server log.
80. Pair the simulator app by opening the pairing URL (in Expo Go, `exp://127.0.0.1:8081/--/pair?server=<encoded tunnel URL>#code=<code>`). Confirm the `Paired with Swipe at <host>` banner appears, the server logs `[swipe] paired a device`, and reusing the same code returns `401`.
81. Select a component, send a request, keep a version and confirm the Kept card shows `Added to pull request #12`; confirm the commit exists on the session branch on the bare remote. Stop the server with Ctrl+C and confirm `cloudflared` is gone and the tunnel URL stops working.
82. On a real iPhone (not yet run): build a development build with the app's URL scheme, scan the printed QR code with the camera, confirm the app opens and pairs, then keep a version over the tunnel with `--pr` and a real `gh`; stop the server and confirm the tunnel stops.

## One-link remote hand-off (development build, real iPhone)

These steps cover the one-link hand-off on a physical iPhone with a development build. They have not been run on a physical phone yet: the simulator part was verified with a scratch development build, a local bare remote, a fake `gh` and real `cloudflared` quick tunnels; a real phone, an EAS-installed development build, scanning the terminal QR with the camera and real GitHub `gh` are still to be run.

83. Build and install a development build of an app with `expo-swipe` (the Babel plugin and `<SwipeProvider>`) and a URL scheme in `app.json` (`expo.scheme`), for example with `npx expo run:ios --device`. Enable Developer Mode on the iPhone.
84. On the Mac, start Metro (`npx expo start --dev-client`) and in a second terminal start `npx expo-swipe --remote --pr --device-label Designer` from the app folder. Confirm the output has the warning line, `[swipe] remote address: https://…`, `[swipe] metro address: https://…/m/<secret>/`, a single `[swipe] hand-off link: <scheme>://?__expo_url=…`, a QR code and the terminal-keys line. Confirm the link contains no `token` and no pairing code.
85. Scan the QR code with the iPhone camera and open it in the development build. Confirm the app loads the bundle through the tunnelled Metro address (not localhost), shows `Paired with Swipe at <host>` briefly, and the Mac terminal prints `[swipe] paired a device: 1 (Designer)`.
86. Change a visible string in a component and save it on the Mac. Confirm Fast Refresh updates the app through the tunnel without a reload.
87. Force-quit and relaunch the development build (or reload from the dev menu). Confirm the app loads the bundle and stays paired without scanning a new link; the terminal does not print a second `paired a device` line, and a keep works without pairing again.
88. Select a component, send a request, keep one version. Confirm the Kept card shows the pull request line; on the remote confirm the session branch commit has `Swipe-Device: Designer` and the pull request body has `Device: Designer` and `device: Designer` on the keep.
89. Press `p` in the server terminal and scan the new link on a second iPhone (or a second simulator development build). Confirm the second device pairs as `2 (device-2)` or `(Designer-2)`, both devices can keep, and their keeps are attributed separately. Press `1` in the terminal and confirm the first device gets `401` on its next request and its stored pairing is cleared; press `r` and confirm all devices are revoked and their links stop working.
90. From another machine or phone outside the tunnel, request the Metro tunnel address without the secret path and with `/swipe-token`; confirm `401` (and `404` for `/swipe-token` with the valid secret path). Stop the server with Ctrl+C and confirm both tunnel addresses return Cloudflare's `530` and no `cloudflared` process from this server remains.

## Setup checks: init and doctor

Steps 91–96 cover the CLI setup checks. They were verified on 2026-12-21 with the packed 0.5.0 tarball in fresh apps outside this repository (Expo SDK 58 with Expo Router, Expo SDK 58 with `App.tsx`, and bare React Native 0.89.1) on the iPhone 18 Pro simulator (iOS 27.2); a physical-phone pass is pending.

91. In a fresh app, run `npx expo-swipe doctor`. Confirm it prints one line per check (`PASS`, `FAIL`, `N/A`, or `UNKNOWN` with a reason), exits 1 when an applicable check fails, and that each failure has a `fix:` command or pasted lines. Run `npx expo-swipe doctor --json` and confirm the same results as JSON.
92. Run `npx expo-swipe init` (no flags). Confirm it prints unified diffs for the Babel config and the root component (`src/app/_layout.tsx`, `app/_layout.tsx`, or `App.tsx`), writes nothing (`git status` unchanged), and prints install commands only for missing packages. Run `npx expo-swipe init --write`, confirm `npx expo-swipe doctor` passes, the app's typecheck passes, and a second `npx expo-swipe init` plans no changes.
93. Modify a target file without committing it, run `npx expo-swipe init --write`, and confirm it refuses and names the file; rerun with `--force` to apply.
94. Run `npx expo-swipe doctor --lan` and `npx expo-swipe init --lan --write`. Confirm the Metro `/swipe-token` route is added to `metro.config.js` (or created in an Expo app with none) and `.swipe-token` is added to `.gitignore`. Run `npx expo-swipe doctor --remote` and `--pr` and confirm the URL scheme, `expo-dev-client`, `cloudflared`, Metro port, `gh` sign-in and git remote checks, with `UNKNOWN` ("could not tell") for a computed `app.config.ts` rather than a guessed pass.
95. Start the server with a mode flag while one required piece is missing (for example `--lan` without the Metro route) and confirm it prints the same one-line fix as `doctor` before starting.
96. In each fresh app, start the server and Metro, turn Swipe on, select a component, send a request, wait for versions, and tap **Keep**. Confirm the kept file is written and the app keeps running, and in the `App.tsx` app that the kept version still default-exports `App` (a version that drops `export default` is dropped before it is offered).

## Prototype loop: new app, Ask, Add component, New screen

Steps 97–123 cover the loop from `expo-swipe new` to a kept screen, in a scratch app outside this repository. On 2026-12-23, on the iPhone 18 Pro simulator (iOS 27.2, Expo Go) with an app built from `3313142`, these were checked through the UI: the app launch, the pill, selection (`HabitItem x5`), the Ask composer and send, the Add component → Browse Reusables search and pick, and the New screen form with four previews. On 2026-12-23, on the same simulator with an app generated by `npx expo-swipe@0.7.0 new` and a `HabitCard` component added by hand (0.7.0 generated no `src/components/` files), the full loop was checked through the UI: selection, Ask (4 versions, Keep, diff keeps the default theme import), Add component from Reusables, Luce and Open UI, New screen form, four previews and Keep, the home-screen `Weekly →` link, and the duplicate-route refusal. That run found four things, fixed after 0.7.0: `new` could generate an app with no component to select (now rejected and retried), New screen Keep lost the kept card when Expo Router remounted the app (the card now returns), generated screens had no visible back control (the screen prompt now forces one), and Open UI names could be very long with full-screen demo previews (names are capped and the insert prompt asks for a compact piece). Steps 101–102 (the new component requirement), 116 (the Back control), and 117–118 (the kept card after remount) still needed a run on a build that includes those fixes.

Later on 2026-12-23, on the same simulator with a package packed from `main` (0.8.0), that run was done: `new --prompt` wrote `src/components/HabitRow.tsx` and `src/components/StatCard.tsx`; Today and Stats rendered, each with a visible Back control; the tag read `HabitRow x5`; all four New screen previews showed a visible **Back** control; **Keep** wrote `app/weekly.tsx`, the app remounted and the kept card came back with `Kept app/weekly.tsx`, `Linked from app/index.tsx` and **Open /weekly**; **Open /weekly** opened the screen and **Back** returned home; an Open UI pick from `List Item Accordion Expand Interaction` was named `ListItemAccordionExpand`, and 4 of 4 insert versions rendered. One residual: the adapted Open UI piece was still a multi-group list that made the parent row tall, so the insert prompt now asks for one piece sized to a single parent row (step 113's optional Send checks this on the next run).

Remaining blockers, not verified: a physical-phone pass on a real iPhone; a live Mobbin pass, which needs a Mobbin Pro account (`--mobbin` is off by default); Windows, which is untested and out of scope; gluestack Patterns, which are not integrated because of their terms of service.

### Setup

97. Build a local package from `main` in this repository: run `npm install` (it builds) and `cd packages/swipe && npm pack --pack-destination <scratch>/pack`. When `expo-swipe` 0.7.0 or later is available from npm, skip this step, use `npx expo-swipe@0.7.0` in step 98 and leave out the tarball install.
98. From a scratch folder outside any git repository, run `node <repo>/packages/swipe/bin/expo-swipe.js new habit-proto --prompt "a habit tracker with today and stats screens"`. Confirm it prints the files it wrote, that `npm install` ran, the commits `chore: scaffold habit-proto` and `feat: generate initial app`, and the next steps (`cd habit-proto`, `npx expo start --ios`, `npx expo-swipe`). The Nexus call can take a few minutes and gives up after five; a reply that fails a check is asked once more. If a check fails, `new` exits 1, names the file and the reason, and leaves the scaffold runnable. That is a generation failure, not a UI failure: rerun in a new folder.
99. In `habit-proto`, run `npm install -D <scratch>/pack/expo-swipe-<version>.tgz` and commit it (`git commit -am "chore: use local expo-swipe"`), so later `git checkout` restores cleanly. Confirm `npx expo-swipe doctor` passes. Confirm `src/theme.ts` still has `export const theme = {…}` and `export default theme;`. Note how the generated components import it: `grep -rn "from '../theme'" src app`. A default import (`import theme from '../theme'`) is the case fixed in 0.7.0.
100. Start the server with `npx expo-swipe` from `habit-proto` and wait for `Nexus pool ready (8 workers)`. In a second terminal, run `npx expo start --ios --clear` and let it open Expo Go on the booted simulator. No `--lan` or token is needed on the simulator.

### New app opens (`expo-swipe new`)

101. Confirm `new` wrote at least one component under `src/components/` (`find src/components -name '*.tsx'`) and that a screen imports it. Confirm the generated Today screen loads with no red screen and the round Swipe button sits at the bottom right (`swipe-toggle`, label `Swipe off`). Open the Stats screen the way the app links to it and confirm it renders and has a visible back control.
   - **Failure signs:** a red screen or a `Unable to resolve module` error means the generated reply passed the checks but does not run (file an issue with the file). A missing Swipe button means `SwipeProvider` or the Babel plugin is not active (rerun `doctor`).

### Ask with theme tokens (regression check for PR #38)

102. Tap the Swipe button, then a habit card. Confirm the pill (Ask, Style, Scope, More) appears and the tag (`swipe-label-name`) reads `<Component> xN` (names vary per generation, for example `HabitCard x4` or `HabitItem x5`). Confirm the server logs `[swipe] tokens: source=theme tokens=N skipped=N` with N > 0 once the card is selected.
103. Tap **Ask** (`tool-ask`), type `make the habit card warmer with a soft shadow` in `redesign-input` and tap the send arrow (`redesign-send`, label `Send message`). Confirm a one-line plan appears, then `4 versions ready · first in X.Xs` (`redesign-status`). The strip label (`swipe-label` inside `swipe-strip`) should read `N of 4 · <direction>`. Swipe the strip and confirm every card in the list changes.
   - **Failure sign (the pre-#38 bug):** zero versions and `No usable versions came back. Try again or reword the request.`.
   - **Partial drop:** fewer than 4 versions (`N of 3`) is a partial drop. Ask does not log drop reasons on the server, so record it as a note rather than a pass.
   - **Optional negative control:** run this step against a server built from `3313142` with a default-import component. It should show the failure message. If it does not, this step is not testing the fix.
104. Tap **Keep** (`swipe-keep`). Confirm the kept card (`swipe-kept`) shows `Kept src/components/<Component>.tsx` (`kept-title`) and `N of M values from your theme` (`kept-token-usage`). Tap **View diff** (`view-diff`) and confirm the diff uses `theme.colors.*`, `theme.spacing.*` or `theme.radius.*` rather than matching raw hex values or numbers, and keeps the file's existing theme import. Tap **Close** (`diff-close`), then **Done** (`swipe-done`). Confirm the app keeps running. Restore with `git checkout -- src/components/<Component>.tsx`.

### Add component from React Native Reusables

105. With the habit card still selected, tap **Scope** (`tool-scope`). Confirm the row shows `All N` and the Whole app icon, and an **Add component** button (`scope-add-component`). Tap **Add component**. Confirm the panel title is `Add inside <Component>`, the name field is prefilled with `NewComponent`, and there is a row of three icon buttons labelled **Open UI**, **Reusables** and **Luce** with an **Options** sliders icon (`insert-options`).
106. Tap the **Reusables** icon (`insert-reusables-toggle`). Type `button` in `Search React Native Reusables…` (`reusables-query`) and tap search (`reusables-search`). Confirm a Button result (`reusables-result-button`) is listed, with All / Components / Blocks filters.
107. Tap the Button result. Confirm the search closes, the name becomes `ButtonExample` (the `Example` suffix is added because the parent's `react-native` import already has a `Button`), the description fills, and the chip reads `Reusables: Button — component` (`insert-selection-chip`). Open **Options** (`insert-options`) and confirm the File field placeholder shows `src/components/ButtonExample.tsx` (`insert-file`).
108. Tap **Send** (`insert-send`). Confirm `Asking Nexus for four ButtonExample components…`, then the strip (`insert-label`, `N of 4 · <direction>`) with the new button drawn as the last child inside every habit card.
   - **Failure signs:**
     - `No usable versions came back. Try again or change the description.`, with `[swipe] insert candidate dropped: unknown token: …` in the server log: the token fix is missing from the server.
     - `cannot add a component to <Component>: …`: the parent has several returns or a conditional root. Pick another card.
     - `src/components/ButtonExample.tsx already exists; choose another component name`: an earlier run left the file. Delete it and send again.
109. Use the arrows (`insert-prev`, `insert-next`) to move between versions, then tap **Keep** (`insert-keep`). Confirm `Kept 2 files`, with `src/components/ButtonExample.tsx` and the parent file listed (`insert-kept`), and that the app keeps running with the button in place. Run `git status` and `git diff` and confirm:
   - the new file starts with `// Adapted from React Native Reusables "Button" (…). MIT License, Copyright (c) 2025 Founded Labs.`
   - the new file has one named export `ButtonExample` and no props
   - the parent file gains `import { ButtonExample } from './ButtonExample'` (or a similar relative path) and `<ButtonExample />` as the last child of its root.
110. Tap **Done** (`insert-done`). Restore with `git checkout -- <parent file>` and `rm src/components/ButtonExample.tsx`.

### Add component from Luce and Open UI

111. Open **Scope → Add component** again and tap the **Luce** icon (`insert-luce-toggle`). Search `thinking` in `Search Luce components…` (`luce-query`, then `luce-search`), or leave the box empty to list all 8. Confirm results (`luce-result-<slug>`) show the name, the `@luce-ui/<slug>` package and a description. Confirm the Mac now has `~/.swipe/luce/llms.txt`. Tap one. Confirm the chip reads `Luce: <name> — @luce-ui/<slug>` and the name and description fill.
   - **Failure sign:** an inline `luce-error` (for example a 502 or 504) means the Mac could not reach `luceui.dev`.
112. Optional: tap **Send**. Confirm versions stream and none imports `react-native-reanimated`, Skia or `@luce-ui/*`. Candidates that load Reanimated or worklets are dropped and logged as `insert candidate dropped`. Tap **Discard** (`insert-discard`).
113. Remove the chip (`insert-selection-remove`, label `Remove reference`), tap the **Open UI** icon (`insert-openui-toggle`), and search a word such as `list` in `Search Open UI snippets…` (`openui-query`, then `openui-search`). The first search downloads about 4 MB to `~/.swipe/openui/snippets.json` and can take up to 30 s. Confirm the results (`openui-result-<id>`) show a thumbnail, title, app and tags. Tap one and confirm the chip reads `Open UI: <title> — <app>`. Optional: **Send**, check the versions (each should be one compact piece, such as a single row or a small control group, that leaves the parent card about as tall as before, not a stacked list of several groups), then **Discard**. Tap **Cancel** (`insert-cancel`).

### New screen (Expo Router)

114. Tap **Scope → Whole app** (`scope-whole-app`). Confirm the Theme and Navigation icon buttons and a **New screen** button (`app-action-screen`). Tap **New screen**.
115. Confirm the form (`screen-form`): the title `New screen`, a `/` prefix with the route field (`screen-route`) prefilled `new-screen`, `Describe the new screen…` (`screen-prompt`), and a **Cancel** close icon (`screen-cancel`). The note is hidden for Expo Router layouts; tap **Options** (`screen-options`) to show `Keep writes app/new-screen.tsx and adds a link on the home screen when it can.`. Clear the route and type `weekly`; the note now names `app/weekly.tsx`. Type `a weekly summary of habit streaks with a bar per day` and tap **Send** (`screen-send`).
   - **Failure signs:** `Use lowercase letters, digits and dashes, like promo.` means the slug is invalid. `app/weekly.tsx already exists; choose another route` means a file is left over from an earlier run: delete it.
116. Confirm `Asking Nexus for four /weekly screens…` (`screen-status`), then a full-screen preview (`screen-preview`) and the strip (`screen-label`, `N of 4 · <direction>`). Use the arrows (`screen-prev`, `screen-next`) and confirm each preview renders and shows a visible **Back** control at the top. A version showing `This screen failed to render. Swipe to another version.` has Keep disabled.
   - **Failure sign:** `No usable screens came back. Try again or change the description.` back on the form, with `[swipe] screen candidate dropped: <reason>` in the server log.
117. Tap **Keep** (`screen-keep`). The app may flash as Expo Router picks up the new route file and remounts; the panel comes back on its own. Confirm the kept card (`screen-kept`) shows `Kept app/weekly.tsx` and `Linked from app/index.tsx` (`screen-link`), and an **Open /weekly** button (`screen-open`). Tap **View diff** (`screen-view-diff`): the diff shows `app/weekly.tsx` as a new file and `app/index.tsx` with one added `<Link href="/weekly" …>Weekly →</Link>`. When the generated home already had the **Stats →** link, the new link sits right after it with the same `style`, and there is no second `Link` import. Tap **Hide diff**. Confirm `app/weekly.tsx` exists, has a default export with no props, and imports only `react`, `react-native` and packages the root layout imports.
   - **Failure sign:** an error with `409` / `app/weekly.tsx already exists` means the file appeared between Send and Keep; `app/index.tsx` must be unchanged. Restore and repeat.
   - **Not linked:** `Not linked: <reason>` instead of `Linked from app/index.tsx` means the generated home screen could not take a link (for example it returns `<Redirect>`, `<Text>` or a self-closing root). Note the reason; the diff then shows only `app/weekly.tsx`, `app/index.tsx` is unchanged, and the rest of this step and step 118 still apply except the home link.
118. Tap **Open /weekly** (`screen-open`). Confirm the panel closes and the kept screen renders inside the app's stack without a restart. While Swipe is on, its overlay takes taps for selection, so the screen's **Back** control and links respond only after you turn Swipe off (tap the round Swipe button, or **More → Swipe off**); a Back that does nothing with Swipe on is expected, not a failure. If Expo Router shows its unmatched-route screen, Fast Refresh had not picked up the new file yet: go back and tap again. Go back to Home and confirm it shows **Weekly →** (next to **Stats →** when the app had it) and that tapping it opens Weekly again. Reload the app (`r` in Metro) and confirm the link is still there. Run `git status` and confirm it lists `app/weekly.tsx` and `app/index.tsx`.
   - **Skip case:** run `rm app/weekly.tsx` on the Mac (leave the home link in place), then run **Scope → Whole app → New screen** again with route `weekly`, **Send** and **Keep**. Confirm the kept card shows `Not linked: app/index.tsx already links to /weekly`, **View diff** shows only `app/weekly.tsx`, `git diff app/index.tsx` shows only the link from step 117, and **Open /weekly** still navigates.
119. Optional conflict check: run **Scope → Whole app → New screen** again with route `weekly` and tap **Send**. Confirm it is refused with `app/weekly.tsx already exists; choose another route`, and nothing is written.

### Cleanup

120. In `habit-proto`, run `git status` and confirm only the files from steps 109, 117 and 118 were ever written (`app/weekly.tsx` and `app/index.tsx` for New screen). Restore with `git checkout -- <changed files>` (including `app/index.tsx`) and `rm app/weekly.tsx`, then confirm `git status` is clean.
121. Stop Metro and the Swipe server with Ctrl+C. Confirm nothing is left on the ports with `lsof -ti:4318` and `lsof -ti:8081`.
122. Close Expo Go on the simulator. Delete the scratch app folder and the pack folder (`rm -r <scratch>/habit-proto <scratch>/pack`).
123. Optional: delete `~/.swipe/openui`, `~/.swipe/reusables` and `~/.swipe/luce` to make the next run test cold downloads. They are safe to delete.
