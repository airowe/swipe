# Swipe: build plan

**Deadline: Sunday, Dec 20, 11:59 PM ET** (8:59 PM Pacific). Aim to submit by 6 PM ET.

Written Thursday, Dec 17. It is self-contained, so a new coding session can start from this file alone.

## What we're building

Tap any component in a running Expo app, say what's wrong with it, and swipe through four live redesigns without losing your place. Keep one, and Swipe writes it to the source file as a clean diff.

**For:** React Native developers who know a screen looks wrong, but have to describe it in words, wait, reload and navigate back to see each attempt.

**Why it needs speed:** choosing between four options only feels like swiping if they arrive in seconds.

**Project description (180 characters max):**

> Tap any component in your running Expo app, say what's wrong, and swipe through four live redesigns without losing your place. Keep one and it lands in your code as a clean diff.

## The demo has to show this

1. Open a small shop app. Add a product, set the quantity to 2 and type a gift note.
2. Turn on Swipe and tap the plain product card. It highlights and shows the component name and file.
3. Type "plain and cramped, make me want to buy it."
4. Versions appear as they finish. Swipe through them. Quantity and note stay put.
5. Tap **Keep**. The file changes on disk, the diff appears, and the app still shows quantity 2 and the note.

Anything that doesn't serve these five steps is out of scope.

**Out of scope:** Android, production builds, editing several components at once, accounts, cloud hosting, an editor extension, class components.

## What we already know

Measured in a throwaway prototype on Dec 16–17 (iPhone simulator, Expo SDK 58, development mode):

| Question | Result |
|---|---|
| Can a running app swap in new component code without a reload? | Yes. New code was usable 129–165 ms after saving. |
| Is switching smooth? | Yes. 100 switches, 16.7 ms median frame, 18.7 ms worst. |
| Does state survive? | Yes, when the hooks match. If they differ, only that component resets. |
| Can Nexus write four versions quickly? | First ready in 2.6–3.6 s. All four in 5.6, 6.7 and 10.0 s over three rounds. |
| Is the code good? | 12 of 12 compiled, kept state and passed behaviour tests. |

Lessons to carry over:

- Render every version through one stable host component. Swapping the component type directly loses state.
- Compare hooks by normalised signature, so `''` and `""` count as the same.
- A swipe that starts on a text field does nothing, and a right swipe can trigger the iOS back gesture. Put the swipe gesture on Swipe's own bar, not on the component.
- React Native's red error screen covers the fallback when a version crashes. Test-render each version before offering it.
- Some replies arrive wrapped in code fences. Strip them.

**Not proven yet:** tap to source file, components that import other local files, saving the kept version, and a real phone.

## How it works

Three parts in one repo:

- **`packages/swipe/babel`**: a development-only Babel plugin. It wraps each exported component and records its file path, export name and imported modules.
- **`packages/swipe/client`**: the in-app button, tap overlay, prompt box, swipe bar and host component.
- **`packages/swipe/server`**: a local Node process. It reads the source file, asks Nexus for four versions at once, checks them, streams them to the app, and writes the kept one.
- **`example/`**: the shop app used in the demo.

### Design decisions

**Tap to component.** React Native's inspector function `getInspectorDataForViewAtPoint` returns the tapped element. From there, walk up React's internal tree to the nearest Swipe host, which knows its file path. This avoids parsing stack traces. It relies on React internals, which is acceptable for a development tool pinned to one Expo version.

**Local imports.** A version can only import what the original file already imports, plus `react` and `react-native`. The plugin passes those modules to the host, so versions can use the app's own buttons and theme.

**Calling Nexus.** Run `claude -p --model auto --tools ""` with Nexus connected, as in the speed test. It added about 0.5 s of startup per request. The plan only allows `auto`, which chose an Ultra-fast DeepSeek model for all 12 test requests.

**Checks before a version is shown.** It compiles, imports only allowed modules, has the same hook signature, and renders without throwing. A failed version is dropped, and the counter says "3 ready".

**Safety.** The server listens on `127.0.0.1` only. It writes only to files inside the project that the plugin registered, and only when the file is unchanged since the versions were made.

## Schedule

### 1. Thursday until 6 PM: prove tap to source

The riskiest piece goes first. Build the plugin, host and overlay just far enough to tap a component and see its file path.

**Done when**, in an app with nested components and one list:

- tapping five different components shows the right name and file each time
- editing a file normally still hot-reloads and keeps state with the plugin on
- a component that imports another local component can be swapped

**If it isn't working by 6 PM:** drop the plugin. Developers wrap components by hand with `swipeable(Card, 'src/Card.tsx')`. The demo looks almost the same, and the README says so plainly.

### 2. Thursday evening: four versions from a prompt

Server takes a file path and a complaint, requests four versions in parallel, runs the checks and streams each one as it finishes.

**Done when** the first version appears in the app within 5 s of sending, without waiting for the others.

### 3. Friday: swipe and keep

- Swipe bar with the counter, direction name, Keep and Discard.
- **Keep** writes the file, hot reload takes over, and the diff shows in the app and the terminal.
- **Discard** leaves the file exactly as it was.

**Done when** the full five-step demo works twice in a row from a cold start. This is the version you could submit.

Friday 10 PM ET: submission walkthrough on Discord.

### 4. Saturday: make it good

In this order, stopping when time runs out:

1. Loading, error and empty states in the Swipe interface.
2. Test on a second, different component, such as a list row or a header.
3. Try it on a real iPhone.
4. "More like this": ask for four new versions based on the current one.

**Feature freeze: Saturday 8 PM ET.** Only fixes after that.

### 5. Sunday: submit

| Time (ET) | Task |
|---|---|
| 10 AM | Fresh clone, follow the README exactly, fix what breaks |
| 12 PM | Record the video |
| 1 PM | Submission office hours |
| 3 PM | Capture and redact final Nexus screenshots |
| 5 PM | Open every link in a private window |
| **6 PM** | **Submit** |

## If time runs short, cut in this order

1. "More like this"
2. Real iPhone
3. In-app diff (show it in the terminal)
4. Babel plugin (wrap by hand)

Never cut: live swiping with state kept, Keep writing the file, or the video.

## Submission checklist

- [ ] Public GitHub repo, started fresh for this entry
- [ ] README: what it does, setup steps, dependencies, model settings (Nexus Auto), known limits
- [ ] README credits: third-party libraries, coding tools used, and the Dec 16–17 prototype with its test results
- [ ] No keys in the repo or its history. The Nexus key is in `~/.claude/settings.json`
- [ ] Project description, 180 characters or fewer
- [ ] Screenshot 1: Nexus **Analytics → Usage**, showing total tokens and model names, redacted
- [ ] Screenshot 2: Nexus **Savings**, showing estimated savings and spend, redacted
- [ ] Short note on how Nexus contributed
- [ ] Demo video in **Adam's own voice**. AI voiceovers make the entry ineligible
- [ ] Timestamped copy of everything submitted
- [ ] Click "I'm ready to submit", then submit from the [dashboard](https://ultra-fast-buildathon.fireworks.ai/dashboard)

Take both Nexus screenshots every evening as well, so there's proof from throughout the build.

**Check before relying on it:** the kickoff slides gave indie weights of user value 40%, technical execution 30%, demo 25% and documentation 5%. The official rules page still says final weights are pending.

## Video outline

1. **Problem.** "I can see this card looks wrong. Describing it, waiting and reloading for each attempt is slow."
2. **Demo.** The five steps, in one unbroken take with a real request. Don't speed up the footage. If you do, say so on screen.
3. **How it was built.** Claude Code through Nexus Auto, for both the build and the live redesigns.
4. **Required line.** "My favorite feature about Fireworks Nexus is…" One honest option: Auto picked an Ultra-fast model by itself, so four redesigns arrived in seconds.

## Starting the build session

The project must be built through Nexus, so run it in Claude Code from a terminal with Nexus connected:

1. Make a new, empty project folder and copy this file into it.
2. Run `nexus claude status`. It should say `Connection: on` and `Model: auto`.
3. Run `claude` in that folder and paste:

> Read SWIPE-PLAN.md and do stage 1 only. Write a failing test before each piece of logic. Work on a feature branch and don't commit until I approve. Show me the stage 1 checks passing on the iPhone simulator, then stop.

4. After a few requests, open Nexus **Analytics → Usage** and confirm they appear. If they don't, the work isn't counting, so fix that before going further.

Go one stage at a time, and start each from a working app.
