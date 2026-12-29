# Handing a build to a designer with Swipe

Swipe's pull request mode turns a designer's choices on their phone into a pull request on your repository. Every **Keep** is still written into the working folder on your Mac so it stays live in the app, and in addition is recorded as one commit on a session branch and collected in one pull request for you to review.

This guide follows Expo's current documentation for SDK 58: [development builds](https://docs.expo.dev/develop/development-builds/introduction/), [creating a development build](https://docs.expo.dev/develop/development-builds/create-a-build/), [using a development build](https://docs.expo.dev/develop/development-builds/use-development-builds/) and [internal distribution](https://docs.expo.dev/build/internal-distribution/).

## 1. Make a development build with Swipe in it

A development build is your own version of Expo Go with `expo-dev-client` and your native configuration. Expo Go cannot open the one-link launch URL of remote mode, and it has no native modules beyond its own. On the same Wi-Fi, an app that runs in Expo Go also works there with `--lan`.

1. In your app, install the dev client and Swipe:

   ```sh
   npx expo install expo-dev-client
   npm install --save-dev expo-swipe
   ```

   Then let the CLI add and check the rest:

   ```sh
   npx expo-swipe init --remote --pr --write
   npx expo-swipe doctor --remote --pr
   ```

   `init --remote` adds the Babel plugin, wraps `<SwipeProvider>` behind `__DEV__`, adds `expo.scheme` to `app.json` (when `app.json` is plain JSON) and `.swipe-token` to `.gitignore`, and prints the `expo-dev-client`/`cloudflared` install commands. It leaves computed `app.config.js`/`.ts` and bare React Native `Info.plist` schemes to you. `doctor --remote --pr` checks the URL scheme, `expo-dev-client`, `cloudflared`, Metro, `gh` sign-in and the git remote, and prints the exact fix for anything missing. The manual steps are in [Using Swipe in your own Expo or React Native app](USING-IN-YOUR-APP.md). Keep the provider behind `__DEV__` (see "Before you ship" in that guide) and make sure `app.json` has a unique `ios.bundleIdentifier`.

2. Build and install on the designer's iPhone with one of these methods:

   **Local build (no Expo account, no paid Apple account for a plugged-in device):** connect the iPhone to your Mac, enable Developer Mode on the phone, then:

   ```sh
   npx expo run:ios --device
   ```

   Expo prebuilds, compiles, installs and starts the development server. (Requires macOS with Xcode.)

   **EAS development build (Expo account; a paid Apple Developer account is required for a device build):**

   ```sh
   npm install --global eas-cli
   eas login
   eas build --platform ios --profile development
   ```

   Install the build by scanning the QR code, from the expo.dev dashboard, or with Expo Orbit, then enable Developer Mode on the iPhone. Do not set `ios.simulator` for a device build.

   **Internal distribution (ad hoc, paid Apple Developer Program, up to 100 iPhones per year):** add `"distribution": "internal"` to an `eas.json` profile, register the designer's device, rebuild, and send them the install URL:

   ```sh
   eas device:create
   eas build --platform ios --profile preview
   eas device:list
   ```

   A device must be registered before the build that will include it; on new Apple Developer memberships Apple may take 24–72 hours to process a new device. In CI, pass `--non-interactive --refresh-ad-hoc-provisioning-profile` (EAS CLI 19.1.0+) after adding a device.

3. Rebuild only when native code, `app.json` or the Expo SDK changes. JavaScript and TypeScript changes (including everything Swipe keeps) only need Metro.

## 2. Start Metro and the Swipe server on the same Wi-Fi

On your Mac, from the app folder:

```sh
npx expo start --lan
```

In a second terminal, also from the app folder:

```sh
npx expo-swipe --lan --pr
```

If a required piece for a chosen mode is missing (for example the Metro `/swipe-token` route, `.swipe-token` in `.gitignore`, `cloudflared`, `gh` sign-in or a git remote), the server prints the same one-line fix that `npx expo-swipe doctor --lan --pr` prints, then starts as before. Run `npx expo-swipe doctor --lan --pr` beforehand to see every check, and `npx expo-swipe init --lan --write` to add the safe file edits.

- `--lan` listens on `0.0.0.0:4318`, creates a fresh random token at every start, writes it to `.swipe-token` (gitignored) and prints your Mac's LAN address. Every request from the phone must send that token. The app fetches it from Metro's `/swipe-token` route, so add the route to `metro.config.js` once (copy it from the "On a real phone" section of [USING-IN-YOUR-APP.md](USING-IN-YOUR-APP.md)).
- `--pr` (or `SWIPE_PR=1`) turns on pull request mode. At start Swipe checks that the app folder is inside a git repository with a remote, that `gh` is installed and signed in (`gh auth login` once beforehand), and that a branch is checked out. It prints one line:
  - `[swipe] pull request mode on: base=<branch> branch=swipe/<date>-<id>`, or
  - `[swipe] pull request mode is off: <reason>` and starts without pull request mode. It never prompts for credentials and never prints tokens.
- `claude` must be installed and signed in on the Mac (Fireworks Nexus is optional), unless you use `--model apple`; the designer's phone never talks to the model directly.

The designer needs the installed development build and the same Wi-Fi network as the Mac. They open the project from the dev-client launcher or by scanning Metro's QR code.

## 3. What the designer does, and what you get

The designer taps the round Swipe button (label `Turn on Swipe`), selects a component, describes a change in **Ask** (typed text, voice, photo/camera, an ordinary link or a Figma frame link), swipes through the four live versions, and taps **Keep**. Style edits, resize, reorder and delete work the same way.

- The kept change is written into the working folder on your Mac, so it stays live in the app on the phone.
- In pull request mode, exactly the files Swipe wrote are also committed as one commit on a session branch named `swipe/<date>-<short id>` (one branch per server session, one commit per keep), pushed to your remote, and collected in one pull request against the branch you had checked out when the server started.
- The Kept card adds one line: `Added to pull request #12`, or a plain sentence saying what failed. The token count line stays.
- The pull request title and body list the component, the request, the style name, the token count when there is one, and every keep in the session. Request text is treated as data, length-capped and never passed through a shell.
- Your checkout is left alone: your current branch, staged files, and unrelated uncommitted edits are exactly as they were. Commits are built with a temporary git index and pushed directly to the session branch, so Swipe never switches branches or touches your index.
- If a file Swipe is about to commit already had uncommitted edits from you before the keep, Swipe skips the commit for that keep and says so on the Kept card; the local keep still succeeds.
- If the session's pull request is merged or closed, the next keep starts a new session branch and pull request. Swipe never pushes to the default branch and never force-pushes.
- If the commit, push or pull request step fails, the keep still succeeds locally and the Kept card shows one plain sentence describing what failed.

## From anywhere (remote mode)

`--lan` needs the designer's phone on the same Wi-Fi as your Mac. For a designer at home or in another office, add `--remote` (or `SWIPE_REMOTE=1`). Remote mode keeps the Swipe server on `127.0.0.1`, connects to Metro there (it does not change where Metro itself listens), puts a Swipe-owned proxy with a session credential in front of Metro, and starts two Cloudflare quick tunnels with `cloudflared` on your Mac. You run one command and send one link; the designer's development build loads the JavaScript bundle from the tunnelled Metro and pairs with the Swipe server in the same step.

**What you need:** [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) (`brew install cloudflared`) and Metro running for the app on port `8081` (or pass `--metro-port <n>`). The quick tunnels need no Cloudflare account and no login; they are a development service with no uptime guarantee, a 200 in-flight request cap, no Server-Sent Events (Swipe uses long-polling), and a new hostname each start. Traffic is decrypted at Cloudflare's edge; see [SECURITY.md](../SECURITY.md).

**Start it** in two terminals from the app folder:

```sh
npx expo start --dev-client
```

Check the setup first with `npx expo-swipe doctor --remote --pr`; `npx expo-swipe init --remote --write` adds the Babel plugin, `<SwipeProvider>` behind `__DEV__`, `expo.scheme` in `app.json` and `.swipe-token` in `.gitignore` where it can do so safely.

```sh
npx expo-swipe --remote --pr
```

Add `--device-label <name>` (or `SWIPE_DEVICE_LABEL`) if you want the first device that pairs to be called something other than the generated `device-1`. `--remote` always requires a token (192 bits, generated at start and printed once), enables the hardening in [SECURITY.md](../SECURITY.md) (constant-time checks, per-address lockout after failed attempts, realpath checks on every request path, body and text caps), and prints:

```
[swipe] remote mode: this server can change your app's source and run code workers. Anyone with the link can reach it until you stop the server.
[swipe] remote address: https://<random>.trycloudflare.com
[swipe] metro address: https://<random>.trycloudflare.com/m/<session-secret>/
[swipe] hand-off link: <app-scheme>://?__expo_url=https%3A%2F%2F<random>.trycloudflare.com%2Fm%2F<session-secret>%2F
[swipe] pairing code: single use, expires in 10 minutes. Scan to open the app and pair:
<QR code>
[swipe] terminal keys: p = new pairing link, 1-9 = revoke device, r = revoke all
```

If Metro is not running on the Metro port, Swipe prints one line saying so and continues with the Swipe server only (it prints the older pairing link instead of the hand-off link). If a tunnel does not start, Swipe tries three more times, waiting up to 30 seconds in between. On a network that blocks outgoing UDP, it starts the tunnel over HTTP/2 instead. If the public addresses do not answer within 30 seconds, Swipe prints a warning with the link and says when they start to work. If the Metro tunnel still cannot start, Swipe continues with the Swipe tunnel only.

**The one link.** The link uses your app's URL scheme from `app.json` (`expo.scheme`), or `--pair-scheme <scheme>` / `SWIPE_PAIR_SCHEME` (for a bare React Native app, use the scheme registered in its `Info.plist`). It is the SDK 58 development-build launch form `{scheme}://?__expo_url={encoded manifest URL}`. Opening it (scan the QR with the iPhone camera, or send the link) opens your development build at the tunnelled Metro address. The proxy injects a small bootstrap into the bundle carrying the Swipe server address and a single-use pairing code; the app exchanges the code at `POST /pair/exchange` in a JSON body over HTTPS for its own device credential, and shows `Paired with Swipe at <host>`. The Swipe token is never in the link, and the pairing code is not in the link either. The Metro session credential is in the URL path (never a query string); see [SECURITY.md](../SECURITY.md) for what it exposes.

**The hand-off link is the pairing secret until it is redeemed or expires.** Anyone holding the link can load the bundle with its Metro credential, read the single-use pairing code from the bootstrap and exchange it for a full-access device credential, so treat the link like a password and send it only to the designer you intend to pair. The code is single use, the link stops pairing once one device has redeemed it, a later bundle fetch with the same Metro credential carries no code, and the code expires after 10 minutes.

**Reloading and relaunching.** The device credential is saved on the device for that server address (`expo-file-system`, detected at runtime; without it Swipe prints one warning line and keeps the pairing in memory only). A reload or relaunch reuses it without a new scan. On an iPhone, the development build reopens your app by itself only after you allow local network access on Expo's launcher screen. Until then, a relaunch stops at that screen; tap your project there to open it, still without a new scan. Credentials expire after 24 hours and are cleared when the Swipe server itself rejects them, for example after you revoke the device. A server restart changes both tunnel addresses, so scan a fresh link after one.

**More than one device.** Press `p` in the server terminal to print a new one-link and QR for another device. A server without a terminal prints a `kill -USR2 <pid>` command that does the same; see [Run Swipe on a server](SERVER.md). Each pairing gets its own 24-hour credential and its own Metro session credential; the server prints a short line when each device pairs, for example `[swipe] paired a device: 1 (Ava)`. With `--pr`, every keep records the device label in the commit (`Swipe-Device: <label>`) and in the pull request body (`Device: <label>` and `· device: <label>` on each keep). The label is your `--device-label` (`Ava`, then `Ava-2`, `Ava-3` for later devices) or a generated short name (`device-1`, `device-2`, …); nothing is read from the device. Press `1`–`9` to revoke that device or `r` to revoke all devices and all outstanding links without restarting; revoked devices lose both the Swipe server and Metro access. The existing pairing link (`<scheme>://pair?server=…#code=…`) still works.

**Stop it.** Press Ctrl+C in the server terminal (or send `SIGINT`/`SIGTERM`). Swipe stops both `cloudflared` tunnels, closes the Metro proxy, the server and the pool, and exits; both addresses stop working. If the server is killed abruptly, kill the leftover `cloudflared` processes too.

**What is protected, and what is not**

- Metro is not reachable without the session credential: the proxy checks the credential on every HTTP request and WebSocket upgrade, rejects anything else with `401` (rate limited and locked out per address), blocks `/swipe-token` and Metro's debugger and open-on-this-Mac routes, rejects path traversal and caps request bodies. Fast Refresh works through the proxy; the development build's own dev-menu/inspector sockets connect to the origin root without the credential and are rejected through the tunnel.
- Anyone with the hand-off link has the Metro credential in the URL path: Cloudflare's edge sees it and can read the app's source, and anyone the link is forwarded to can load the bundle while the server runs. Until it is redeemed or expires (10 minutes), the hand-off link is the pairing secret: the bundle bootstrap carries the single-use pairing code, so anyone with the link can pair one device and obtain that device's full Swipe server credential. The code is single use, the link stops carrying a code after one device redeems it, and the code expires in 10 minutes. After redemption, the Metro credential grants Metro read and Fast Refresh for that device's 24-hour lifetime, or until you revoke the device or stop the server; it is always rejected by the Swipe server. Rotate by stopping the server or revoking devices.
- Your Mac must still be on and running both Metro and the Swipe server; if it sleeps or goes offline the designer cannot load the app or keep changes. There is no hosted service.
- TestFlight and store release builds still cannot work: the Babel plugin strips selection code in production builds, and live versions need Metro.
- `cloudflared` quick tunnels are for development only, have no uptime guarantee, rate-limit rapid tunnel creation, and terminate TLS at Cloudflare's edge. Do not leave a tunnel running longer than you need it.
- Devices in one server session share the same permissions (no separate accounts or per-device restrictions); revocation is in memory only, and a server restart clears all devices and requires a new scan.
- The one-link approach is for Expo development builds. Expo Go cannot open a custom-scheme launch link with a path credential, and a bare React Native debug build chooses its bundle URL from `RCTBundleURLProvider` (localhost:8081 or the Dev Settings host/port) with no equivalent link; use `--lan` or Expo's tunnel for those.

**What was verified with a real tunnel:** on the iPhone 18 Pro simulator with a scratch Expo development build outside this repository, real `cloudflared` quick tunnels, a local bare git remote and a fake `gh`: the hand-off link opened the development build at the tunnelled Metro address, the bundle (including the `multipart/mixed` response the dev launcher requests) loaded through the proxy, the app paired (`[swipe] paired a device: 1 (device-1)`) and wrote `swipe-pairing.json`; a reload reused the stored pairing without a new scan; unauthenticated requests to the Metro address got `401` and `/swipe-token` with the credential got `404`; stopping the server stopped both tunnels and both addresses returned Cloudflare's `530`. Fast Refresh through the `/hot` WebSocket and one kept version with `Swipe-Device: Designer` in the commit and the pull request body were verified on the simulator through the same proxy over localhost, because Cloudflare rate-limited further quick tunnel creation (`429`) during the run.

**On a real iPhone** (2026-12-28, iPhone 16 Pro, iOS 27.3, `expo-swipe` 0.13.1 from npm, a development build made with Xcode, `--remote` without `--pr`): the hand-off link opened the app and paired it once, one request showed its first version in 4392 ms and all four in 9819 ms, Keep changed only `ProductCard.tsx` and Fast Refresh showed the result, and a force-quit and relaunch stayed paired. Stopping the server stopped both addresses (`530`).

Not verified: a development build installed from EAS, scanning the terminal QR with a phone camera, real GitHub `gh`, Android, and more than one physical device at once.

## 4. Limits

- **Your Mac must be running Metro and the Swipe server** on the same network as the designer's phone. If the Mac sleeps, goes offline or changes network, the app cannot load, versions cannot be generated and keeps cannot be recorded.
- **TestFlight and store release builds cannot work.** The Babel plugin strips selection code in production builds, and live versions need Metro; a release build has neither.
- **No hosted service.** There is no cloud relay, sign-in, or support for GitLab or Bitbucket; pull request mode uses the `gh` CLI on your Mac and GitHub only.
- **No auto-merge, reviewers or labels.** Swipe opens or updates the pull request body only. If the pull request is merged or closed, a new session branch is started on the next keep.
- **One session per server process.** The session branch, pull request number and keep list live in memory; restarting the server starts a new session.

## What was verified

- On the iPhone 18 Pro simulator (iOS 27.2, Expo Go 58.0.9) with a scratch app in its own git repository, a local bare remote and a fake `gh` on `PATH`: `npx expo-swipe --pr` printed the preflight line; one generated keep and one Style keep produced two commits on the session branch, each touching only `src/GreetingCard.tsx`; the working folder kept the changes live while the developer branch (`main`), `HEAD`, a staged file and an unrelated dirty file were unchanged; the Kept card read `Added to pull request #12` both times.
- With `--pr` on a folder that is not a git repository, the server printed `[swipe] pull request mode is off: the app folder is not inside a git repository` and started without pull request mode.
- With the flag off, the example app kept a version exactly as before (no pull request line on the Kept card).
- Unit tests cover the preflight checks, commit/push/PR flow with temporary repositories and a fake `gh`, dirty-file skipping, soft failures, merged-PR session reset, and message builders.

## What was not verified

- Installing a development build on a physical iPhone with `npx expo run:ios --device`, EAS or internal distribution. The `--remote` run on a real iPhone used a build made with Xcode.
- Connecting from a real phone over `--lan --pr` with the Metro token route.
- Opening or editing a pull request against real GitHub with the real `gh` CLI; tests use a fake `gh`, and pull request mode was deliberately not run against the Swipe repository itself.
