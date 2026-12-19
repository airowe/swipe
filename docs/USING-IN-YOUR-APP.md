<p align="center"><img src="assets/swipe-icon.svg" width="96" height="96" alt="Swipe icon"></p>

# Using Swipe in your own Expo app

Swipe is a development tool. It runs next to your app on your Mac, edits your source files when you tap **Keep**, and is not meant to ship in a release build.

> **Status.** Swipe was built and tested inside this repository with the `example/` app (Expo SDK 58, React Native 0.88, React 19, iOS simulator and Expo Go). The steps below are written from the source and mirror how `example/` is wired. They have not yet been run end to end on an app outside this repository, so treat this as a first-pass guide and please open an issue if a step fails.

## What you need

- macOS, Node.js 20 or newer, and an Expo app on SDK 58 (React 19, React Native 0.80 or newer) that runs in Expo Go or a development build
- [Claude Code](https://claude.com/claude-code) CLI (`claude` on your `PATH`) connected to Fireworks Nexus: `nexus login`, `nexus claude on`, and `nexus claude status` should report `Connection: on` and `Model: auto`
- Your app in a git repository, so every kept change is a reviewable diff
- Optional: `whisper-cli` for voice input and Google Chrome for link screenshots (see the main [README](../README.md#requirements))

## 1. Get and build Swipe

```sh
git clone https://github.com/airowe/swipe.git
cd swipe
npm install
```

`npm install` also builds the Babel plugin and the server.

## 2. Add the Swipe package to your app

Swipe is not on npm yet. Pack it from the clone and install the tarball as a dev dependency:

```sh
cd swipe/packages/swipe
npm pack --pack-destination /path/to/your-app
cd /path/to/your-app
npm install --save-dev ./swipe-0.0.0.tgz
npx expo install expo-ai
```

Installing the tarball (not the folder) matters: it copies real files into `node_modules/swipe`, so Swipe uses your app's single copy of React and Metro needs no extra configuration. `expo-ai` is required because the client bundle references it; it is only loaded on devices that have Apple's on-device model.

Add `swipe-0.0.0.tgz` to your `.gitignore`, or commit it if your team should share the same build.

## 3. Add the Babel plugin

In `babel.config.js`:

```js
const swipePluginModule = require('swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
```

The plugin wraps each exported component in your project so Swipe can map a tap back to its source file. It skips `node_modules` and anything outside `root`. Restart Metro with a clean cache after adding it:

```sh
npx expo start --clear
```

## 4. Wrap your app

Put `SwipeProvider` around the root of your app (`App.tsx`, or the root `_layout.tsx` in an Expo Router app):

```tsx
import { SwipeProvider } from 'swipe';

export default function App() {
  return (
    <SwipeProvider>
      <YourApp />
    </SwipeProvider>
  );
}
```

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

## 5. Start the Swipe server for your app

From the Swipe clone, point the server at your app's folder:

```sh
SWIPE_ROOT=/path/to/your-app node packages/swipe/server/dist/server/src/main.js
```

Wait for `Nexus pool ready (8 workers)`, then start your app as usual (`npx expo start`). Turn Swipe on from its floating button, tap a component, and describe the change.

`SWIPE_ROOT` must be the same folder you passed as `root` to the Babel plugin. Other settings: `SWIPE_PORT` (default `4318`) and `SWIPE_POOL_SIZE` (default `8`).

## 6. On a real phone (optional)

By default the server only listens on `127.0.0.1`. To use a phone on the same Wi-Fi:

```sh
SWIPE_LAN=1 SWIPE_ROOT=/path/to/your-app SWIPE_TOKEN_FILE=/path/to/your-app/.swipe-token \
  node packages/swipe/server/dist/server/src/main.js
```

LAN mode requires a token on every request. The app fetches it from Metro, so add this route to your `metro.config.js`:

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

## What Swipe expects from your code

- **Components are exported** from files inside your project root. Swipe selects the nearest exported component around the view you tapped.
- **One file per change.** A kept version rewrites the component's source file, so every place that component is used changes together.
- **Versions reuse your imports.** A generated version may only import modules the file already imports, plus `react` and `react-native`. It must keep the same export name and the same hooks in the same order, which is how your screen state survives while you swipe.
- **Direct style controls work on literals.** Colour, size and spacing controls edit literal values in `StyleSheet.create`. Values that come from tokens (for example `colors.brand`) are changed through Nexus on Keep.
- **App-wide Theme** looks for a source file named like `theme`, `colors` or `palette` that exports colour literals. **Navigation** looks for a root layout named `_layout`, `RootLayout` or `App`.

## Before you ship

Remove Swipe from release builds: load the Babel plugin only in development and do not render `SwipeProvider` in production. Keeping `swipe` in `devDependencies` makes it harder to ship by accident.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Tapping a component selects nothing | The Babel plugin is not active. Check `babel.config.js`, then `npx expo start --clear` |
| The panel says the server cannot be reached | The server is not running, or on a phone it was started without `SWIPE_LAN=1` |
| Requests return 401 on a phone | The `/swipe-token` Metro route is missing, or `SWIPE_TOKEN_FILE` does not match the path Metro reads |
| Versions never arrive | `nexus claude status` does not report `Connection: on`, or the pool has not finished warming |
| Keep is refused | The file changed on disk after the versions were generated. Send the request again |
| "Unable to resolve module expo-ai" | Run `npx expo install expo-ai` |

## Updating Swipe

Pull the clone, run `npm install` there, then repeat step 2 to pack and reinstall the tarball.
