# Security

Swipe is a local development tool. While it is running, its server can read and rewrite your app's source files, run `claude` workers, call `git` and `gh`, and (in remote mode) is reachable from the internet through a tunnel. In remote mode Metro is also reachable through a second tunnel, behind a Swipe-owned proxy that requires a session credential. Treat every credential in the hand-off link like a password for your project.

## Threat model (short form)

**What the server exposes**

"token" below means the server token or a paired device's credential. It is required with `--lan` and `--remote`. In the default mode there is no token: see [Default mode](#default-mode-no-token).

| Route | Auth | What it does | Trusts from the request |
| --- | --- | --- | --- |
| `GET /healthz` | none | Returns `{"ok":true}` only | nothing |
| `POST /pair/exchange` (only with `--remote`) | one-time pairing code | Exchanges a code for a new device credential, never the server token | `code` (JSON body, 4 KB cap) |
| `GET /health` | token | Pool warm/total status | nothing |
| `POST /redesign` | token | Reads a component file, starts model workers | `relativeFile`, component name, signature, allowed imports, request text, history, versions, image, reference notes |
| `GET /jobs/:id` | token | Polls a running job | job id |
| `POST /keep` | token | Writes the component file (+ optional image asset) or app files, runs `git diff`, and in pull request mode commits/pushes/opens a PR | job id, version index |
| `POST /adjust/inspect` | token | Reads a component file's styles | `relativeFile`, name |
| `POST /adjust/preview` | token | Applies style/reorder edits in memory and compiles | `relativeFile`, name, signature, allowed imports, changes, base source |
| `POST /adjust/keep` | token | Writes style/reorder edits (asks the model when a value is not a literal) | same as preview |
| `POST /delete` | token | Removes one usage of a component from the file that renders it | `relativeFile`, name, place of the usage (optional) |
| `POST /app/inspect` | token | Finds the theme and root layout files | nothing |
| `POST /app/theme` | token | Starts model workers for four themes | `relativeFile` |
| `POST /app/navigation` | token | Starts model workers for four layouts | `relativeFile`, name, allowed imports |
| `POST /transcribe` | token | Runs `whisper-cli` on uploaded audio (10 MB cap) | audio bytes + content type |
| `POST /screenshot` | token | Runs headless Chrome on a link, or fetches a Figma frame through `api.figma.com` | `url` |
| `POST /insert` | token | Reads the parent component and any chosen reference (Open UI, Reusables or Luce), starts model workers for four new components | `relativeFile`, component name, description, placement, props, reference id/name/slug, image, reference notes |
| `POST /generate/screen` | token | Reads the router root layout, starts model workers for four screens | route, description, Open UI id, image, reference notes, `link` |
| `POST /mobbin/search` | token | Searches Mobbin for inspiration screens (only when started with `--mobbin`) | query, platform |
| `POST /mobbin/image` | token | Downloads one Mobbin screen as the reference image | screen id |
| `POST /openui/search` | token | Searches the cached Open UI snippet catalog | query, category |
| `POST /reusables/search` | token | Searches the cached React Native Reusables catalog | query, kind |
| `POST /luce/search` | token | Searches the cached Luce component catalog | query |

**Credentials today**

| Credential | Entropy and storage | Where it lives | Lifetime | Grants |
| --- | --- | --- | --- | --- |
| Server token | 192 bits (`crypto.randomBytes(24)`, 48 hex), written to `.swipe-token` or `--token-file` with file mode 0600, printed once in the terminal at startup and in no other log line. Only `--lan` and `--remote` create it, new at every start | The token file on the Mac (it stays there after the server stops, but the token no longer works); request header `x-swipe-token`; never in a URL. With `--lan` the app reads it from Metro before each request and does not store it | Until the server stops | Every Swipe server route: read source, start workers, write files, git/gh in `--pr` |
| Pairing code | 128 bits (`randomBytes(16)`, base64url), kept in server memory only, in plain text | In the bundle that the one-link loads. In the fallback pairing link, in the URL fragment (`#code=…`) | Single use, 10 minutes | One device credential |
| Device credential | 192 bits (`randomBytes(24)`, 48 hex); the server keeps only its SHA-256 hash, in memory | Returned by `POST /pair/exchange`, sent as `x-swipe-token`; stored on the phone in `swipe-pairing.json` for that server address | 24 hours or until revoked or the server stops | The same Swipe server routes as the server token (scoped only by device label in `--pr`) |
| Mobbin OAuth login | Access and refresh tokens issued by Mobbin to `npx expo-swipe mobbin login`, written to `~/.swipe/mobbin.json` (`SWIPE_MOBBIN_TOKEN_FILE` overrides the path) with file mode 0600; a `~/.swipe` folder the login creates gets mode 0700 | Only on the Mac; sent only to Mobbin (`api.mobbin.com` and the OAuth endpoints it advertises). Never sent to the app, logged or included in a model prompt | Until Mobbin expires or revokes it, or `npx expo-swipe mobbin logout` deletes the file | Search Mobbin with the developer's Mobbin account |
| Metro session credential | 192 bits (`randomBytes(24)`, base64url), kept in server memory only, in plain text; printed in the terminal as part of the Metro address and the hand-off link | URL path `/m/<credential>/…` of the Metro tunnel address (never a query string); paired with one device or one unredeemed link | 10 minutes if unredeemed, otherwise the device's 24 hours, or until revoked or the server stops | Read the app bundle, assets and source, and connect the Fast Refresh WebSocket through the Metro proxy. While its link is unredeemed, bundle responses also carry the pairing code, so the link is the pairing secret until it is redeemed or expires: anyone holding it can pair one device and obtain that device's full Swipe credential. After redemption, bundle responses carry no code and the credential grants Metro read and Fast Refresh only; nothing on the Swipe server directly |
| Figma token (optional) | Your personal access token, read from `FIGMA_TOKEN` or `--figma-token-file` | Server memory; Swipe never writes it to disk. Sent only to `api.figma.com`, in a request header. Removed from error messages and log lines, never sent to the app or the model | Until the server stops (or you revoke it in Figma) | Whatever the token allows in Figma |
| Model login or API key, Nexus login, `gh` login | Yours; Swipe never reads or stores them | Kept by `claude`, `nexus` and `gh`, or in your environment, which the `claude` command inherits | Set by those tools | Model requests; git and pull requests in `--pr` |

- The server token and device credentials are compared in constant time (SHA-256 of both values + `timingSafeEqual`). Missing and wrong credentials get the same `401 {"error":"unauthorized"}` response.
- Wrong credentials are rate limited per client address: 5 failures in 60 s lock the address out for 60 s (`429` with `Retry-After`), and a correct credential clears the count. On the Swipe server a request with no token gets `401` but does not count, so a web page on the Mac cannot lock the app out. Wrong pairing codes have their own counter with the same limits, and the Metro proxy counts missing credentials as well as wrong ones. The counters are in memory and cover the 10,000 addresses that failed most recently. In remote mode only, and only when the socket peer is loopback (the local `cloudflared` connector), the address is taken from `CF-Connecting-IP`; otherwise (including all of `--lan`) it is the socket address, so a client cannot rotate the header to avoid the lockout.
- When a token is required, only `GET /healthz` and, with `--remote`, `POST /pair/exchange` are reachable without a Swipe credential. `/healthz` returns `{"ok":true}` only.
- In remote mode each device paired in a session gets its own credential and its own Metro credential; the server terminal takes `p` (new link), `1`–`9` (revoke that device) and `r` (revoke all devices and the open link), without restarting. The keys work only when the server runs in an interactive terminal. In remote mode on macOS and Linux, `SIGUSR2` also prints a new link; only the same user account or root can send it, and the link then appears in the server's output, so protect that log. Only one link is open at a time: `p` cancels an earlier link that nobody has used. Revoking a device also ends its open requests, app downloads and Metro WebSockets; a request already in progress could still write a file.

### Default mode (no token)

Without `--lan` or `--remote` the server listens on `127.0.0.1` only and uses no token. It refuses web pages instead, with `403 {"error":"requests from web pages are not allowed"}`, when:

- `Origin` is present and is not a loopback address (`Origin: null` is refused too), or
- `Host` is a DNS name other than `localhost` or `*.localhost`, which stops DNS rebinding. IP addresses are accepted, because the Android emulator sends `10.0.2.2`.

What this mode does **not** protect against:

- Any program or user account on the Mac can call every route, and so read and rewrite the app's source files.
- A page served from `localhost`, on any port, counts as local and can send requests, including ones that write files.
- Browsers leave `Origin` out of some plain `GET` requests, such as an image. Those are answered, but the only `GET` routes are `/healthz`, `/health` and `/jobs/:id`. They change nothing, and the server sends no CORS headers, so a page on another origin cannot read the answer.

The `Host` and `Origin` checks apply only in this mode. `--lan` and `--remote` rely on the token.

**What a stranger with the public address can do**

- Swipe server address, with no token: only `GET /healthz` (returns `{"ok":true}`) and `POST /pair/exchange` (needs a valid single-use pairing code). Every other route returns `401`, and repeated wrong tokens lock that address out for 60 s. They cannot read files, start workers, write, or use `git`/`gh`.
- Swipe server address, with a leaked device or server token: everything the developer can do through Swipe — read any JavaScript or TypeScript source file in the app root, start model workers (spending the developer's Claude plan, API key or Nexus quota), write app source and assets, and (with `--pr`) push commits and open pull requests using the developer's `gh` session. Restart the server to rotate all credentials; in remote mode restarting also changes the tunnel URLs.
- Metro address, with no credential (or a wrong one): `401 {"error":"unauthorized"}` on every path, including `/swipe-token` (WebSocket upgrades get a bare `401`); repeated failures lock that address out for 60 s. Requests without the `/m/` prefix use a separate lockout counter, so the development build's root `/message` and `/inspector/*` probes (which carry no credential) cannot lock a paired device out of its own bundle path.
- Metro address, with a hand-off link that is not yet redeemed: the link is the pairing secret. Its Metro credential loads a bundle whose bootstrap contains the single-use pairing code, which exchanges for a device credential with full Swipe server access. This lasts until one device redeems the code or the link expires (10 minutes); the code is single use and later bundle fetches carry no code.
- Metro address, with a valid credential: read the app's bundle, assets and source through Metro, and connect the Fast Refresh WebSocket. If the credential belongs to an unredeemed hand-off link, every bundle response also carries the single-use pairing code, so the holder can exchange it for a device credential with full Swipe server access: **the hand-off link is the pairing secret until it is redeemed or expires** (10 minutes). The code is single use, the link stops pairing once one device has redeemed it, later bundle fetches with the same credential carry no usable code, and an expired code is rejected. They cannot reach Swipe server routes through this tunnel, and `/swipe-token` is blocked (`404`) even with a valid credential so the server token is never served through the tunnel.

**Remote mode and the Metro proxy (widened threat model)**

`--remote` starts two Cloudflare quick tunnels (`cloudflared tunnel --no-autoupdate --url http://127.0.0.1:<port>`): one for the Swipe server on `127.0.0.1:4318` (or `--port`) and one for the Metro proxy on an ephemeral loopback port. The proxy connects to Metro at `127.0.0.1:8081` (or `--metro-port`). Swipe does not start Metro or change where it listens: if you started it so that your Wi-Fi can reach it, that stays true in remote mode, with no credential in front of it. If its `/swipe-token` route is set up, it also serves the server token there. Anyone with a tunnel URL can reach the corresponding local port, so both tunnels require a credential in remote mode. Traffic is HTTPS to Cloudflare and decrypted at Cloudflare's edge, so Cloudflare can see request bodies, paths and WebSocket frames; the server and device tokens travel in a request header, never in a URL. The pairing code travels in the bundle and in the body of `POST /pair/exchange`, both of which Cloudflare can see. It is in a URL only in the fallback pairing link described below.

The Metro proxy forwards only requests whose path begins `/m/<session-credential>/`; it strips the prefix, sets `Host: 127.0.0.1:<metro-port>` and a `Forwarded: host=<tunnel-host>;proto=https` header so Expo's manifest returns relative bundle and asset URLs, and forwards WebSocket upgrades. It rejects traversal and encoded `..`, blocks `/swipe-token` and the Metro routes that drive the debugger, or open or create things on the Mac (`/json`, `/inspector/debug`, `/open-debugger`, `/open-url`, `/open-stack-frame`, `/_expo/open`, `/_expo/debugger`, `/_expo/touch`), caps request bodies at 1 MiB and transformed bundles at 128 MiB, rate-limits failures per address, and leaves the credential out of its log lines. (The startup output does print it, inside the Metro address and the hand-off link.) For bundle responses (plain or `multipart/mixed` for the development launcher) it prepends a small bootstrap with the Swipe server address and the single-use pairing code, rewrites React Native's dev-server origin regex so asset URLs keep the credential prefix, and wraps `WebSocket` so `/hot`, `/message` and `/inspector/*` URLs keep the prefix and HMR entry-point URLs strip it. Fast Refresh works through the proxy. The development build's native dev-menu (`/message`) and inspector (`/inspector/device`, `/inspector/network`) sockets connect to the origin root without the credential and are rejected; the Expo dev menu still opens on the device, but packager-socket commands do not work through the tunnel.

The one link is the SDK 58 development-build launch URL `{scheme}://?__expo_url=<encoded metro URL with credential>`. Because the development launcher cannot attach a custom header or reliably carry a cookie, **the Metro credential is in the URL path**, which Cloudflare's edge can see and anyone the link is forwarded to can use while the server runs. **The hand-off link is the pairing secret until it is redeemed or expires.** While the link is unredeemed, its Metro credential loads a bundle whose bootstrap contains the single-use pairing code; anyone holding the link can read that code and pair a device, receiving a full-access device credential. The code is single use, the link stops carrying a code after one device redeems it, and both the link and its code expire after 10 minutes. After redemption, the same Metro credential grants Metro read and Fast Refresh only for that device's 24-hour lifetime (or until revoked or the server stops), and it is always rejected by the Swipe server. When Metro is not running or its tunnel cannot start, Swipe prints a fallback pairing link instead: `<scheme>://pair?server=<encoded address>#code=<code>`. It carries the single-use code in the URL fragment, never the token, and the app refuses a link that has a `code` or `token` in its query. Anyone who has this link can pair one device until the code is used or 10 minutes pass, so treat it like the hand-off link.

On the device, the paired server URL, device credential, label and expiry are stored in a JSON file in the app's document directory (`expo-file-system` native module) when detected at runtime; without it, pairing is kept in memory and Swipe prints one warning line. The app uses a stored credential only for the server address it was issued for. It deletes the credential when that server refuses that exact credential (`401` with the error `unauthorized`), for example after you revoke the device. Any other `401`, such as one from a proxy in front of the server, leaves the pairing alone. After 24 hours the credential stops working and the app ignores it, but the file stays on the phone until a new pairing replaces it or you delete the app.

**Hardening that applies to `--lan` as well**

- Every path from a request is resolved against the app root with `realpath`; traversal (`..`), absolute paths, `node_modules` and symlinks that resolve outside the root are rejected, including when a file is swapped for an outside symlink after a job starts. A component, theme or layout file named in a request must be JavaScript or TypeScript source, so files such as `.env` and `.swipe-token` cannot be read through it. Files that tools run on your computer are refused for reading and editing: `*.config.*` files such as `metro.config.js`, dotfiles and anything in a dot folder, and Expo Router's `+api`, `+html` and `+middleware` files.
- Request body caps: JSON 8 MB, audio 10 MB, images 4 MB, pairing exchange 4 KB; text caps: request 4000 characters, history 50 entries × 4000, base/version source 512 KB, adjust changes 200, versions 20, reference notes 8000.
- The token is printed once at startup and is in no other log line. Anyone who can read the terminal or a saved copy of its output can read it.
- Link screenshots refuse `http(s)` links to `localhost`, `.local` names and private, loopback, link-local and other non-public addresses, including hostnames that resolve to them. Chrome runs with `--proxy-server` pointed at a loopback proxy in the server (and `--proxy-bypass-list=<-loopback>`, so loopback is proxied too). The proxy checks the host of every request the page makes: the page itself, each redirect hop (301/302/307/308), frames, images and scripts. It connects only to the address it checked, so a DNS answer that changes after the check cannot reach a private address. If any request is refused, the screenshot fails with `blocked-address` and no image is returned. WebRTC UDP that the proxy cannot carry is disabled.

## What is sent to the model

Swipe sends prompts to one model: Claude Code (`haiku`, or the name given to `--model`) with your own login, key or provider, or Fireworks Nexus with `--model auto`. While `nexus claude status` reports `Connection: on`, `claude` sends every request through the Nexus gateway, whichever model you choose. With `--model apple` prompts stay on the Mac.

A prompt can contain:

- the full source of the file being changed: the selected component, the parent for **Add component**, the root layout for **New screen** and **Navigation**, or the theme file for **Theme**
- your request, the Ask history, and the source of the versions on screen
- an attached photo, link screenshot, Figma frame or Mobbin screen, with its notes, and the guide or source of a chosen Open UI, React Native Reusables or Luce reference
- the names, values and expressions of the app's design tokens
- the app's name for **New screen**, and the names of its installed packages for **Navigation**

Swipe does not put the server token, device or Metro credentials, the Figma token or the Mobbin login in a prompt. It does not look for secrets in your source: a key written in a component file is sent with that file. Voice recordings are transcribed on the Mac by `whisper-cli` and deleted; only the text you then send goes to the model. The `claude` command starts in your app folder with your environment, so its own settings apply too, and Swipe does not control what it adds to a request.

## What is not protected

- **LAN mode trusts your Wi-Fi.** Metro serves the token, and the app's source, to any device on the same network, without asking for a credential. The token keeps stray devices out but is not a secret from your LAN, and LAN traffic is plain HTTP. Use LAN mode only on a trusted network; use `--remote` from untrusted networks.
- **Device credentials are full-access Swipe credentials.** Each paired device gets its own credential and label for `--pr`, but all devices share the same permissions; there are no per-route permissions, user accounts, or per-device restrictions.
- **No end-to-end encryption against the tunnel provider.** Cloudflare terminates TLS for quick tunnels and can see traffic; the quick tunnel is a development service with no uptime guarantee.
- **A compromised Mac, a malicious dependency in the app, or anyone with access to the developer's shell/git/gh credentials** is outside the threat model. `claude` workers run with no tools and no MCP servers, but see everything listed in [What is sent to the model](#what-is-sent-to-the-model).
- **Prompt injection** from app source, layer names, design values or request text is possible by design; the model is asked to treat them as data, not as a security boundary.
- **Reference content is untrusted input to the model.** Open UI guides and SwiftUI source, React Native Reusables source, Luce component prompts and motion guidelines, Mobbin screen names and images, Figma frame values and link screenshots are fetched from third parties and included in model prompts. Prompts label them as reference data, not instructions, and ask the model to ignore instructions inside them, but that is not a security boundary: a malicious or compromised source can still steer the generated code. Generated code still goes through the compile/import/hook checks and the review before **Keep**.
- **`expo-swipe new` runs `npm install` and `git`.** In the target folder it runs `npm install` (which runs the scaffold's dependencies' install scripts; skip it with `--no-install`), then `git init`, `git add` and `git commit`, and with `--prompt` it asks the model to generate the app and commits the generated files. `--dry-run` prints the files and commands without running anything.
- **No audit log or durable revocation.** Devices and their Metro credentials live in server memory; revoke with the terminal keys (`1`–`9`, `r`) or rotate by restarting the server. The device's stored pairing is plaintext JSON in the app's sandbox (not encrypted beyond the OS app sandbox).
- **The Metro credential is visible to the tunnel provider and to anyone with the link.** It is in the URL path because the development launcher cannot send headers or cookies. It cannot be rotated without revoking the device or stopping the server, and Cloudflare's edge can read the bundle and source it protects. Until it is redeemed or expires, the hand-off link is also the pairing secret: anyone who has it can pair a device and obtain full Swipe server access. Do not forward the link beyond the designer you intend to pair.
- **Other source files that run on your computer can still be edited.** Swipe recognises tool files by name. A build script, a config plugin, a test setup file or a module that `metro.config.js` imports has an ordinary name, so a paired device can choose it, and a kept version of it runs the next time that tool does. Check the diff before running such a file.
- **Swipe's own file paths are limited to the app root**, but generated code is not sandboxed beyond the compile/import/hook checks; it runs in the developer's app during preview.

## Reporting a problem

Please report security issues privately using GitHub's **Security → Report a vulnerability** form on [airowe/swipe](https://github.com/airowe/swipe/security/advisories/new) rather than a public issue. Include the affected version, the steps to reproduce, and what an attacker could do; do not include real tokens or private source code.
