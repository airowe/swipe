# Run Swipe on a server

Swipe and Metro can run on a Linux machine you leave on, such as a small VPS, while the app runs on a phone anywhere. The phone connects through two Cloudflare tunnels, so you open no ports.

You need a development build of your app on each phone, once. Expo Go cannot open the link. [Hand a build to a designer](HANDOFF.md) shows how to make one; an iOS build needs a Mac or EAS Build.

## 1. Set up the server

Install these as a normal user, not root:

- Node.js, git, and your app's repository with its packages installed
- [Claude Code](https://code.claude.com/docs/en/setup). Run `claude` once to sign in, or set `ANTHROPIC_API_KEY`
- [`cloudflared`](https://pkg.cloudflare.com)
- [`gh`](https://github.com/cli/cli/blob/trunk/docs/install_linux.md), signed in with `gh auth login`, if you want keeps to arrive as a pull request
- Google Chrome or Chromium, if you want to use links as references. Set `SWIPE_CHROME_PATH` if it is not on `PATH`

From the app folder:

```sh
npm install --save-dev expo-swipe
npx expo-swipe init --remote --write
```

Run any commands `init` prints and commit its changes. If you had no development build yet, make it now, because `init` can add the URL scheme that the link needs.

## 2. Start it

`tmux` keeps both programs running after you disconnect. Start Metro first:

```sh
tmux new -s metro
npx expo start --dev-client
```

Press `Ctrl+B`, then `D` to leave it running. Then start Swipe the same way:

```sh
tmux new -s swipe
npx expo-swipe --remote --pr
```

Leave out `--pr` if you do not want a pull request. To check the setup while Metro is running, use `npx expo-swipe doctor --remote --pr`.

## 3. Connect a phone

Swipe prints a QR code and a hand-off link. Scan the code, or send the link to the phone. Swipe waits up to 30 seconds for the new address to work before it prints them. A link pairs one phone and expires after 10 minutes. Treat it like a password.

For another link, run `tmux attach -t swipe` and press `p`.

If you run Swipe without a terminal, it prints a command such as `kill -USR2 12345` in its log instead. Run that command on the server and the new link appears in the log. Anyone who can read the log within those 10 minutes can use the link.

## Good to know

- **A restart changes both addresses.** Phones need a new link afterwards. A pairing also ends after 24 hours.
- **Start Metro before Swipe.** Swipe looks for Metro once, when it starts.
- **If a tunnel does not start,** Swipe tries three more times, waiting up to 30 seconds in between. After that it keeps running without remote access, and you need to restart it.
- **If the server's network blocks outgoing UDP,** Swipe starts the tunnel over HTTP/2 instead. This adds about 10 seconds.
- **If Swipe says the public address does not answer,** the link may not work yet. Swipe keeps checking and prints a line when the address works. If the link has expired by then, print a new one.
- **To remove a phone without a terminal,** restart Swipe. In a terminal, press its number, or `r` for all of them.
- **Do not point ngrok or another tunnel at Swipe's port.** Without `--remote` or `--lan`, Swipe has no password. `--remote` adds the password and pairing.
- **Cloudflare's quick tunnels are for development** and come with no uptime guarantee. [Security](../SECURITY.md) lists what a link gives access to.

## What has been tested

On an x64 Debian machine: setup, starting without a terminal, loading the app's code, and pairing. The phone was a script on the same machine, because Cloudflare was not publishing new tunnel addresses that day.

In a Debian container on ARM: creating an app, connecting over the public address, a redesign, and a keep pushed to a branch. A script stood in for the phone, and stand-ins took the place of the model connection and GitHub's `gh`. Not tested on Linux: a real phone, link screenshots, and voice.
