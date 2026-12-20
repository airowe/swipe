# Handing a build to a designer with Swipe

Swipe's pull request mode turns a designer's choices on their phone into a pull request on your repository. Every **Keep** is still written into the working folder on your Mac so it stays live in the app, and in addition is recorded as one commit on a session branch and collected in one pull request for you to review.

This guide follows Expo's current documentation for SDK 58: [development builds](https://docs.expo.dev/develop/development-builds/introduction/), [creating a development build](https://docs.expo.dev/develop/development-builds/create-a-build/), [using a development build](https://docs.expo.dev/develop/development-builds/use-development-builds/) and [internal distribution](https://docs.expo.dev/build/internal-distribution/).

## 1. Make a development build with Swipe in it

A development build is your own version of Expo Go with `expo-dev-client` and your native configuration. Expo Go cannot be used for a hand-off because it has no way to install Swipe's Babel plugin into your app's bundle.

1. In your app, install the dev client and Swipe:

   ```sh
   npx expo install expo-dev-client
   npm install --save-dev expo-swipe
   ```

   Add the Babel plugin and `<SwipeProvider>` as described in [Using Swipe in your own Expo or React Native app](USING-IN-YOUR-APP.md). Keep the provider behind `__DEV__` (see "Before you ship" in that guide) and make sure `app.json` has a unique `ios.bundleIdentifier`.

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

- `--lan` listens on `0.0.0.0:4318`, creates a fresh random token at every start, writes it to `.swipe-token` (gitignored) and prints your Mac's LAN address. Every request from the phone must send that token. The app fetches it from Metro's `/swipe-token` route, so add the route to `metro.config.js` once (copy it from the "On a real phone" section of [USING-IN-YOUR-APP.md](USING-IN-YOUR-APP.md)).
- `--pr` (or `SWIPE_PR=1`) turns on pull request mode. At start Swipe checks that the app folder is inside a git repository with a remote, that `gh` is installed and signed in (`gh auth login` once beforehand), and that a branch is checked out. It prints one line:
  - `[swipe] pull request mode on: base=<branch> branch=swipe/<date>-<id>`, or
  - `[swipe] pull request mode is off: <reason>` and starts without pull request mode. It never prompts for credentials and never prints tokens.
- Keep `claude` (routed through Fireworks Nexus) running on the Mac as usual; the designer's phone never talks to the model directly.

The designer needs the installed development build and the same Wi-Fi network as the Mac. They open the project from the dev-client launcher or by scanning Metro's QR code.

## 3. What the designer does, and what you get

The designer taps **Swipe**, selects a component, describes a change in **Ask** (typed text, voice, photo/camera, an ordinary link or a Figma frame link), swipes through the four live versions, and taps **Keep**. Style edits, resize, reorder and delete work the same way.

- The kept change is written into the working folder on your Mac, so it stays live in the app on the phone.
- In pull request mode, exactly the files Swipe wrote are also committed as one commit on a session branch named `swipe/<date>-<short id>` (one branch per server session, one commit per keep), pushed to your remote, and collected in one pull request against the branch you had checked out when the server started.
- The Kept card adds one line: `Added to pull request #12`, or a plain sentence saying what failed. The token count line stays.
- The pull request title and body list the component, the request, the style name, the token count when there is one, and every keep in the session. Request text is treated as data, length-capped and never passed through a shell.
- Your checkout is left alone: your current branch, staged files, and unrelated uncommitted edits are exactly as they were. Commits are built with a temporary git index and pushed directly to the session branch, so Swipe never switches branches or touches your index.
- If a file Swipe is about to commit already had uncommitted edits from you before the keep, Swipe skips the commit for that keep and says so on the Kept card; the local keep still succeeds.
- If the session's pull request is merged or closed, the next keep starts a new session branch and pull request. Swipe never pushes to the default branch and never force-pushes.
- If the commit, push or pull request step fails, the keep still succeeds locally and the Kept card shows one plain sentence describing what failed.

## From anywhere (remote mode)

`--lan` needs the designer's phone on the same Wi-Fi as your Mac. For a designer at home or in another office, add `--remote` (or `SWIPE_REMOTE=1`). Remote mode keeps the Swipe server on `127.0.0.1` and starts a Cloudflare quick tunnel with `cloudflared` on your Mac, so the server is reachable from the internet without a hosted service, account, or sign-in.

**What you need:** [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) (`brew install cloudflared`). Swipe detects it on `PATH` and starts it through its tunnel runner; if it is not installed, Swipe prints one line saying so and keeps the local server running without a tunnel. The quick tunnel needs no Cloudflare account and no login; it is a development service with no uptime guarantee, a 200 in-flight request cap, no Server-Sent Events (Swipe uses long-polling) and a new hostname each start. Traffic is decrypted at Cloudflare's edge; see [SECURITY.md](../SECURITY.md).

**The app bundle still needs to reach Metro.** Swipe's remote mode only tunnels the Swipe server. For the designer's development build to load the JavaScript bundle from your Mac from outside your network, either:

- run Metro through Expo's own tunnel: `npm install --global @expo/ngrok` once, then `npx expo start --tunnel` (Expo's docs: this uses ngrok and exposes a public `exp.direct` URL; see [Expo CLI tunneling](https://docs.expo.dev/more/expo-cli/)), or
- put your Mac and the designer's iPhone on a private tailnet with [Tailscale](https://tailscale.com/) (both sign in; `tailscale up` on the Mac; the phone uses the Mac's Tailscale address), or
- stay on the same Wi-Fi and use `--remote` only when the bundle is already on the device (for example after installing a build that embeds it).

**Start it** from the app folder:

```sh
npx expo-swipe --remote --pr
```

`--remote` always requires a token (192 bits, generated at start and printed once), enables the hardening in [SECURITY.md](../SECURITY.md) (constant-time token check, per-address lockout after failed attempts, realpath checks on every request path, body and text caps), and prints:

```
[swipe] remote mode: this server can change your app's source and run code workers. Anyone with the pairing link can reach it until you stop the server.
[swipe] remote address: https://<random>.trycloudflare.com
[swipe] pairing link: <app-scheme>://pair?server=https%3A%2F%2F<random>.trycloudflare.com#code=<one-time-code>
[swipe] pairing code: single use, expires in 10 minutes. Scan to pair:
<QR code>
```

The pairing link uses your app's URL scheme from `app.json` (`expo.scheme`), or pass `--pair-scheme <scheme>` / set `SWIPE_PAIR_SCHEME` (for a bare React Native app, use the scheme registered in its `Info.plist`). The token is never in the link: the link carries a 128-bit, single-use pairing code in the URL fragment, which is not sent to the server or the tunnel provider.

**Pair the designer's phone.** On a development build with your app's scheme, scan the QR code with the iPhone camera or open the pairing link on the phone. The app sends the one-time code to `/pair/exchange` in a POST body over HTTPS, receives the server token, and shows a small `Paired with Swipe at <host>` confirmation. The pairing code works once and expires after 10 minutes; restart the server (or the developer can regenerate the code by restarting) to pair another device. Pairing is remembered in the app's memory for the session; after a full app reload, scan again.

**Stop it.** Press Ctrl+C in the server terminal (or send `SIGINT`/`SIGTERM`). Swipe stops `cloudflared`, closes the server and pool, and exits; the tunnel URL stops working. If the server is killed abruptly, kill the leftover `cloudflared` process too.

**Limits of remote mode**

- Your Mac must still be on and running both Metro and the Swipe server; if it sleeps or goes offline the designer cannot load the app or keep changes. There is no hosted service.
- TestFlight and store release builds still cannot work: the Babel plugin strips selection code in production builds, and live versions need Metro.
- One designer pairs per server session (a new code replaces the previous one); there are no separate identities, accounts, or per-user permissions.
- `cloudflared` quick tunnels are for development only, have no uptime guarantee, and terminate TLS at Cloudflare's edge. Do not leave a tunnel running longer than you need it.

**What was verified with a real tunnel:** on the iPhone 18 Pro simulator with a scratch app outside this repository, real `cloudflared`, and a fake `gh`: `--remote --pr` printed the warning, tunnel address, pairing link and QR; unauthenticated requests through the tunnel to `/health` and `/adjust/inspect` got `401` and `/healthz` returned `{"ok":true}`; pairing through the tunnel showed `Paired with Swipe at …`; one kept version went through the tunnel, was written locally and recorded on the session branch via the fake `gh` (`Added to pull request #12`); stopping the server stopped `cloudflared` and the tunnel address returned Cloudflare's 530 error. Not verified: a real phone and development build, Expo's `--tunnel` for Metro, Tailscale, scanning the terminal QR with a phone camera, and real GitHub `gh`.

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

- Installing and using a development build on a physical iPhone (`npx expo run:ios --device`, EAS development builds and internal distribution were not built or installed).
- Connecting from a real phone over `--lan --pr` with the Metro token route.
- Opening or editing a pull request against real GitHub with the real `gh` CLI; tests use a fake `gh`, and pull request mode was deliberately not run against the Swipe repository itself.
