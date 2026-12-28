<p align="center"><img src="docs/assets/swipe-icon-1024.png" width="96" height="96" alt="Swipe icon"></p>

# Swipe

[![npm version](https://img.shields.io/npm/v/expo-swipe.svg)](https://www.npmjs.com/package/expo-swipe)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Expo SDK 58](https://img.shields.io/badge/Expo%20SDK-58-000020.svg)](https://expo.dev)
[![React Native 0.80+](https://img.shields.io/badge/React%20Native-0.80%2B-61dafb.svg)](https://reactnative.dev)

**Tap any component in your running Expo or React Native app, say what's wrong, and swipe through four live redesigns.** Keep one and it lands in your code as a diff.

![Tapping a product card, asking for a bold look, swiping through four redesigns in the running app, and keeping one as a code change](docs/assets/swipe-demo.gif)

You don't have to know what to ask for. "Feels flat" is enough, and picking from four is easier than describing one.

## Try it

You need a Mac, an Expo SDK 58 or bare React Native app in a git repository, and [Claude Code](https://code.claude.com/docs/en/setup) signed in. From your app folder:

```sh
npm install --save-dev expo-swipe
npx expo-swipe init --write    # adds the Babel plugin and SwipeProvider, then checks the setup
npx expo-swipe                 # starts the Swipe server
```

Then start your app in a second terminal with a clean cache (`npx expo start --clear`), tap the Swipe bubble, tap a component, and ask.

To see the edits before they are written, run `npx expo-swipe init` without `--write`. If something doesn't work, `npx expo-swipe doctor` says what to fix.

No app to try it on? This makes one with Swipe already set up:

```sh
npx expo-swipe new my-app --prompt "a habit tracker with today and stats screens"
```

## Common questions

**What does it cost?** Swipe is free and MIT licensed. The redesigns come from your own Claude login, or an API key at about $0.01 per request with the default Haiku model. [Other providers, local models and Apple's on-device model](docs/USING-IN-YOUR-APP.md#choose-a-model) are options too.

**How fast is it?** In the clip above, the first version took 4.9 seconds and all four took 9. It varies with the model and the size of the component. [All measurements](docs/REFERENCE.md#measured-timings)

**What does it do to my code?** Only what you keep is written, to the component's own file, and you see the diff. If the file changed in the meantime, Swipe refuses to overwrite it. It uses your theme's values where it finds them.

**Where does my code go?** The server runs on your Mac. The source of the component you select goes to the model you chose. [Security model](SECURITY.md)

**Does it end up in my production app?** No. `init` loads Swipe only in development, so none of its code is in a production bundle. If you set it up with 0.11.2 or earlier, [change one line](docs/USING-IN-YOUR-APP.md#before-you-ship) to get the same.

## What else it does

- **Adjust by hand:** resize, reorder, restyle or delete a component in the app and keep the result.
- **Show instead of tell:** ask with your voice, a photo, a link or a [Figma frame](docs/REFERENCE.md#figma-links).
- **Add things:** generate [a component or a whole screen](docs/USING-IN-YOUR-APP.md#add-a-component), previewed live before anything is written.
- **Change the whole app:** try four themes or navigation layouts.
- **Hand it to a designer:** [their keeps arrive as one pull request](docs/HANDOFF.md).

The [reference](docs/REFERENCE.md) covers every feature in detail.

## Limits worth knowing

- The server is built and tested on macOS. It has run on Linux in one [container trial](docs/SERVER.md#what-has-been-tested). Windows is untested.
- Expo SDK 58, or bare React Native 0.80 or newer with your app built in Xcode. Older Expo SDKs are not supported.
- Tested on the iOS simulator and an iPhone. Android has been tested on an emulator only.
- Function components only, one component at a time.

[Every known limit](docs/REFERENCE.md#known-limits)

## Documentation

- [Set up your own app](docs/USING-IN-YOUR-APP.md), step by step, with troubleshooting
- [Hand a build to a designer](docs/HANDOFF.md)
- [Run Swipe on a server](docs/SERVER.md)
- [Reference](docs/REFERENCE.md): features, requirements, how it works, timings, limits and credits
- [Security](SECURITY.md) and [changelog](CHANGELOG.md)

**Releases:** `expo-swipe` 0.13.1 prints the `--remote` link only once its address works, or warns you if it does not, and works on networks that block UDP. 0.13.0 made it easier to [run Swipe on a Linux server](docs/SERVER.md). Earlier releases are in the [changelog](CHANGELOG.md).

Found a problem or have an idea? [Open an issue](https://github.com/airowe/swipe/issues).
