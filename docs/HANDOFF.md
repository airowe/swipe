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
