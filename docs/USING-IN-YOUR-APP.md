<p align="center"><img src="assets/swipe-icon.svg" width="96" height="96" alt="Swipe icon"></p>

# Using Swipe in your own Expo or React Native app

Swipe is a development tool. It runs next to your app on your Mac, edits your source files when you tap **Keep**, and is not meant to ship in a release build.

> **Status.** Verified on 2026-12-19 on the iPhone 18 Pro simulator (iOS 27.2), installing the packed `expo-swipe` 0.2.0 tarball with `npm install --save-dev` in two fresh apps outside this repository:
>
> - **Bare React Native 0.89.1** (new architecture, created with `npx @react-native-community/cli init`, no `expo` or `expo-ai` package installed): the Babel plugin with `module:@react-native/babel-preset`, `SwipeProvider` from `expo-swipe`, `npx expo-swipe`, selecting a component, a typed request, four versions, swiping the strip, and **Keep** writing `src/GreetingCard.tsx` on disk while Fast Refresh kept the app running; Style border Keep; resize; reorder; delete with undo; dock at the top, collapse to the bubble, expand, hide behind the tab and restore. `npm install --save-dev expo-swipe` did not install `expo` or `expo-ai`.
> - **Expo SDK 58** (`expo` 58.1.4, `react-native` 0.88.2, `react` 19.3.0) in Expo Go 58.0.9, with `npx expo install expo-ai` and `SwipeProvider` from `expo-swipe/expo`: the same core flow (four versions, swipe, **Keep** writing `src/GreetingCard.tsx` while the app hot-reloaded and kept running), and on-device request chips appeared in **Ask**, confirming the on-device runtime is still wired. `tsc --noEmit` resolves the package types.
>
> The repo's example app also runs with the new entry point. Not yet verified: installing 0.2.0 from the npm registry (the tarball from `npm pack` was used), a physical phone over LAN mode in either app type, the optional props (`pickImage`, `voice`, `applyTheme`) in a bare React Native app, on-device transcript cleanup (the scratch apps had no `voice` prop), Android, and React on the web. Please open an issue if a step fails.

## What you need

- macOS, Node.js 20 or newer, and an iOS app that runs on the simulator:
  - an Expo app on SDK 58 (React 19, React Native 0.80 or newer) in Expo Go or a development build, or
  - a bare React Native app (tested with React Native 0.89.1, new architecture) built with Xcode
- [Claude Code](https://claude.com/claude-code) CLI (`claude` on your `PATH`) connected to Fireworks Nexus: `nexus login`, `nexus claude on`, and `nexus claude status` should report `Connection: on` and `Model: auto`
- Your app in a git repository, so every kept change is a reviewable diff
- Optional: `whisper-cli` for voice input and Google Chrome for link screenshots (see the main [README](../README.md#requirements))

## Expo apps

### 1. Install the package

```sh
npm install --save-dev expo-swipe
npx expo install expo-ai
```

`expo-swipe` has no Expo dependency in its main entry. `expo` and `expo-ai` are optional peer dependencies; install `expo-ai` if you want the on-device request chips and transcript cleanup (Apple Intelligence devices on iOS 26 or later; in Expo Go 58.0.9 the native module is included). On devices without the model, or if you skip `expo-ai` and use the main entry, Swipe works the same way on the Mac with no chips and the transcript left unchanged.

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
npm install --save-dev ./expo-swipe-0.2.0.tgz
npx expo install expo-ai
```

`npm pack` runs the package's `prepack` build. Delete the tarball after installing.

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

The plugin wraps each exported component in your project so Swipe can map a tap back to its source file. It skips `node_modules` (including `expo-swipe`'s own compiled files) and anything outside `root`. Restart Metro with a clean cache after adding it:

```sh
npx expo start --clear
```

### 3. Wrap your app

Put `SwipeProvider` around the root of your app (`App.tsx`, or the root `_layout.tsx` in an Expo Router app):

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

`expo-swipe/expo` wires the on-device runtime (`expo` and `expo-ai`) into `SwipeProvider`. The main entry `expo-swipe` never references Expo, so a bare React Native app can import it without installing Expo packages.

**Upgrading from 0.1.x:** the main entry no longer loads `expo` or `expo-ai`. To keep on-device suggestions and transcript cleanup, change the import from `'expo-swipe'` to `'expo-swipe/expo'` (and keep `expo-ai` installed). If you don't need on-device features, you can stay on `'expo-swipe'` and drop `expo-ai`.

That is enough for tap-to-select, typed requests, four live versions, and Keep.

### Optional props

| Prop | What it enables | Starting point |
| --- | --- | --- |
| `pickImage` | Photo and camera references | Copy [`example/src/attachImage.ts`](../example/src/attachImage.ts); needs `expo-image-picker` and `expo-image-manipulator` |
| `voice` | Spoken requests | Copy [`example/src/voiceRecorder.ts`](../example/src/voiceRecorder.ts); needs `expo-audio` and `expo-file-system`, plus `whisper-cli` on the Mac |
| `applyTheme` | Live preview of app-wide themes | See [`example/src/themeRuntime.ts`](../example/src/themeRuntime.ts): a function that receives the candidate theme module's exports (or `null` to reset) and makes your app re-render with them |
| `onDevice` | Set to `false` to turn off on-device request suggestions and transcript cleanup | Defaults to `true` |
| `serverUrl` | Point at a Swipe server on a non-default address | Defaults to port `4318` on the Mac that serves your Metro bundle |

Install the Expo packages with `npx expo install <package>` so the versions match your SDK.

Without the optional props, Swipe still selects components, sends typed requests, takes link screenshots, edits styles, and keeps changes. The composer's input modes stay visible and say what is missing: **Speak** shows `Voice input is not available in this app.` and **Image** shows `Images are not available in this app.`; **Link** needs no prop (only Google Chrome on the Mac). **Theme** (in the pill's **Scope → Whole app**) without `applyTheme` still asks Nexus and shows four themes in the strip, but your app does not change and no error appears, so pass `applyTheme` if you want to preview themes.

### 4. Start the Swipe server for your app

From your app's folder:

```sh
npx expo-swipe
```

Wait for `Nexus pool ready (8 workers)`, then start your app as usual (`npx expo start`). Turn Swipe on from the **Swipe** button, tap a component, and the Swipe pill appears at the bottom of the screen (above your tab bar or bottom safe area). Tap **Ask** to open the composer and describe the change. Versions arrive above a fixed-height strip with **Keep** and **Discard**; **Keep** writes the file on disk and the app hot-reloads while keeping its state.

`expo-swipe` serves the current directory by default, so run it from the folder you passed as `root` to the Babel plugin. If `claude` is not on your `PATH`, it exits with a one-line message saying Swipe needs Claude Code (routed through Fireworks Nexus) installed.

Flags (a flag wins over its environment variable):

| Flag | Environment variable | Default | What it does |
| --- | --- | --- | --- |
| `--root <dir>` | `SWIPE_ROOT` | current directory | App folder to edit; must match the Babel plugin's `root` |
| `--port <n>` | `SWIPE_PORT` | `4318` | Port to listen on |
| `--lan` | `SWIPE_LAN=1` | off | Listen on all network interfaces for a phone on the same Wi-Fi |
| `--token-file <path>` | `SWIPE_TOKEN_FILE` | `.swipe-token` | Where to write the LAN token |
| `--pool-size <n>` | `SWIPE_POOL_SIZE` | `8` | Number of warm Nexus workers |
| `--help` | | | Show usage |
| `--version` | | | Show the version |

If you change the port, pass the same address to `SwipeProvider` with the `serverUrl` prop.

### 5. On a real phone (optional)

By default the server only listens on `127.0.0.1`. To use a phone on the same Wi-Fi, start it in LAN mode from your app's folder:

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

## React Native without Expo

A bare React Native app (created with `npx @react-native-community/cli init`, no `expo` package) works with the same package and server. No native module and no `metro.config.js` change is needed for the simulator.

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

Import `SwipeProvider` from the main entry, not `expo-swipe/expo`:

```tsx
import { SwipeProvider } from 'expo-swipe';

export default function App() {
  return (
    <SwipeProvider>
      <YourApp />
    </SwipeProvider>
  );
}
```

The main entry has no `expo` or `expo-ai` references, so Metro bundles it without those packages. Using `expo-swipe/expo` in a bare app fails to bundle with `Unable to resolve module expo`; that entry is only for Expo apps.

### 4. Start the server and the app

Start the server from your app's folder, exactly as for an Expo app:

```sh
npx expo-swipe
```

Wait for `Nexus pool ready (8 workers)`. Build and run the app on the simulator as usual (the first native build takes a few minutes):

```sh
npx react-native run-ios
```

Start Metro separately if it is not already running (`npm start`). Fast Refresh and **Keep** work the same way: **Keep** writes the file and Metro reloads it while the app keeps its state.

### What is different without Expo

- **On-device features are off.** Request chips and transcript cleanup need `expo` and `expo-ai`, which only the `expo-swipe/expo` entry loads. In a bare app the composer shows no chips and voice transcripts stay as written; nothing errors.
- **Optional props need your own implementations or Expo modules.** `applyTheme` works without Expo (it is a plain callback). `pickImage` and `voice` need image/audio libraries — the copies in `example/src` use `expo-image-picker`, `expo-image-manipulator`, `expo-audio` and `expo-file-system`. Without them, **Speak** shows `Voice input is not available in this app.` and **Image** shows `Images are not available in this app.`
- **No Expo Go.** The app is a normal native build, so run it with `npx react-native run-ios` (or Xcode). The CLI flags, LAN mode and token route are the same; LAN mode still needs the `/swipe-token` route in your `metro.config.js` (see the Expo phone section).
- **Keep writes the component file in place**, as in an Expo app, and the Babel plugin skips `node_modules` including `expo-swipe`.

## What Swipe expects from your code

- **Components are exported** from files inside your project root. Swipe selects the nearest exported component around the view you tapped.
- **One file per change.** A kept version rewrites the component's source file, so every place that component is used changes together.
- **Versions reuse your imports.** A generated version may only import modules the file already imports, plus `react` and `react-native`. It must keep the same export name and the same hooks in the same order, which is how your screen state survives while you swipe.
- **Direct style controls work on literals.** Colour, size and spacing controls edit literal values in `StyleSheet.create`. Values that come from tokens (for example `colors.brand`) are changed through Nexus on Keep.
- **App-wide Theme** looks for a source file named like `theme`, `colors` or `palette` that exports colour literals. **Navigation** looks for a root layout named `_layout`, `RootLayout` or `App`.

## Before you ship

The Babel plugin does nothing in a production bundle: it checks `api.env('production')` (true when `NODE_ENV` or `BABEL_ENV` is `production`, as in `expo export` and EAS production builds) and returns without transforming anything, so no `__swipeWrap` calls or metadata end up in the output. The plugin still has to be loadable from `babel.config.js`, so guard it there as well — that also lets you drop `expo-swipe` from production installs.

For an Expo app:

```js
const path = require('path');
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [path.dirname(require.resolve('expo/package.json'))],
});

module.exports = function (api) {
  api.cache(true);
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
  api.cache(true);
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

Do not render `SwipeProvider` in production, so the client bundle and its floating controls are never reached:

```tsx
import { SwipeProvider } from 'expo-swipe/expo'; // or 'expo-swipe' without on-device features

export default function App() {
  return __DEV__ ? (
    <SwipeProvider>
      <YourApp />
    </SwipeProvider>
  ) : (
    <YourApp />
  );
}
```

Keeping `expo-swipe` in `devDependencies` makes it harder to ship by accident.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Tapping a component selects nothing | The Babel plugin is not active. Check `babel.config.js`, then `npx expo start --clear` (Expo) or `npx react-native start --reset-cache` (bare) |
| `Cannot find module 'babel-preset-expo'` | Resolve the preset through `expo` as shown in the Expo step 2, or use `module:@react-native/babel-preset` in a bare app |
| `Unable to resolve module expo` or `expo-ai` | You imported `SwipeProvider` from `expo-swipe/expo` in an app without Expo. Use `'expo-swipe'` (bare app), or install `expo-ai` with `npx expo install expo-ai` (Expo app with on-device features) |
| The Swipe pill says the server cannot be reached | The server is not running, or on a phone it was started without `--lan` / `SWIPE_LAN=1` |
| Speak says `Voice input is not available in this app.` | Pass `voice` to `SwipeProvider` |
| Image says `Images are not available in this app.` | Pass `pickImage` to `SwipeProvider` |
| Theme shows four themes but your app does not change | Pass `applyTheme` to `SwipeProvider` |
| Requests return 401 on a phone | The `/swipe-token` Metro route is missing, or `--token-file` does not match the path Metro reads |
| Versions never arrive | `nexus claude status` does not report `Connection: on`, or the pool has not finished warming |
| Keep is refused | The file changed on disk after the versions were generated. Send the request again |
| No request chips in a bare React Native app | Expected: on-device suggestions need Expo (`expo-swipe/expo` with `expo-ai`) |

## Updating Swipe

```sh
npm install --save-dev expo-swipe@latest
```

Restart Metro with `npx expo start --clear` (Expo) or `npx react-native start --reset-cache` (bare) after updating. If you use `expo-swipe/expo`, keep `expo-ai` installed.
