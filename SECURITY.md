# Security

Swipe is a local development tool. While it is running, its server can read and rewrite your app's source files, run `claude` workers, call `git` and `gh`, and (in remote mode) is reachable from the internet through a tunnel. In remote mode Metro is also reachable through a second tunnel, behind a Swipe-owned proxy that requires a session credential. Treat every credential in the hand-off link like a password for your project.

## Threat model (short form)

**What the server exposes**

| Route | Auth | What it does | Trusts from the request |
| --- | --- | --- | --- |
| `GET /healthz` | none | Returns `{"ok":true}` only | nothing |
| `POST /pair/exchange` | one-time pairing code | Exchanges a code for the server token | `code` (JSON body, 4 KB cap) |
| `GET /health` | token | Pool warm/total status | nothing |
| `POST /redesign` | token | Reads a component file, starts model workers | `relativeFile`, component name, signature, allowed imports, request text, history, versions, image, reference notes |
| `GET /jobs/:id` | token | Polls a running job | job id |
| `POST /keep` | token | Writes the component file (+ optional image asset) or app files, runs `git diff`, and in pull request mode commits/pushes/opens a PR | job id, version index |
| `POST /adjust/inspect` | token | Reads a component file's styles | `relativeFile`, name |
| `POST /adjust/preview` | token | Applies style/reorder edits in memory and compiles | `relativeFile`, name, signature, allowed imports, changes, base source |
| `POST /adjust/keep` | token | Writes style/reorder edits (Nexus fallback for non-literals) | same as preview |
| `POST /delete` | token | Removes one usage of a component from the file that renders it | `relativeFile`, name, place of the usage (optional) |
| `POST /app/inspect` | token | Finds the theme and root layout files | nothing |
| `POST /app/theme` | token | Starts model workers for four themes | `relativeFile` |
| `POST /app/navigation` | token | Starts model workers for four layouts | `relativeFile`, name, allowed imports |
| `POST /transcribe` | token | Runs `whisper-cli` on uploaded audio (10 MB cap) | audio bytes + content type |
| `POST /screenshot` | token | Runs headless Chrome on a link, or fetches a Figma frame through `api.figma.com` | `url` |
| `POST /insert` | token | Reads the parent component and any chosen reference (Open UI, Reusables or Luce), starts model workers for four new components | `relativeFile`, component name, description, reference id/name/slug, image, reference notes |
| `POST /generate/screen` | token | Reads the router root layout, starts model workers for four screens | route, description, image, reference notes, `link` |
| `POST /mobbin/search` | token | Searches Mobbin for inspiration screens (only when started with `--mobbin`) | query, platform |
| `POST /mobbin/image` | token | Downloads one Mobbin screen as the reference image | screen id, platform |
| `POST /openui/search` | token | Searches the cached Open UI snippet catalog | query, category, tag |
| `POST /reusables/search` | token | Searches the cached React Native Reusables catalog | query, kind |
| `POST /luce/search` | token | Searches the cached Luce component catalog | query |

**Credentials today**

| Credential | Entropy and storage | Where it lives | Lifetime | Grants |
| --- | --- | --- | --- | --- |
| Server token | 192 bits (`crypto.randomBytes(24)`, 48 hex), written to `.swipe-token` or `--token-file` with file mode 0600, printed once at startup, never logged | Request header `x-swipe-token`; never in a URL | Until the server stops | Every Swipe server route: read source, start workers, write files, git/gh in `--pr` |
| Pairing code | 128 bits (`randomBytes(16)`, base64url), stored hashed (SHA-256) | Only inside the one-link's server-side bundle bootstrap (the existing pairing link carries it in the URL fragment) | Single use, 10 minutes | One device credential |
| Device credential | 192 bits (`randomBytes(24)`, 48 hex), stored hashed | Returned by `POST /pair/exchange`, sent as `x-swipe-token`; persisted on the device for that server address | 24 hours or until revoked or the server stops | The same Swipe server routes as the server token (scoped only by device label in `--pr`) |
| Mobbin OAuth login | Access and refresh tokens issued by Mobbin to `npx expo-swipe mobbin login`, written to `~/.swipe/mobbin.json` (`SWIPE_MOBBIN_TOKEN_FILE` overrides the path) with file mode 0600; a `~/.swipe` folder the login creates gets mode 0700 | Only on the Mac; sent only to Mobbin (`api.mobbin.com` and the OAuth endpoints it advertises). Never sent to the app, logged or included in a model prompt | Until Mobbin expires or revokes it, or `npx expo-swipe mobbin logout` deletes the file | Search Mobbin with the developer's Mobbin account |
| Metro session credential | 192 bits (`randomBytes(24)`, base64url), stored hashed | URL path `/m/<credential>/…` of the Metro tunnel address (never a query string); paired with one device or one unredeemed link | 10 minutes if unredeemed, otherwise the device's 24 hours, or until revoked or the server stops | Read the app bundle, assets and source, and connect the Fast Refresh WebSocket through the Metro proxy. While its link is unredeemed, bundle responses also carry the pairing code, so the link is the pairing secret until it is redeemed or expires: anyone holding it can pair one device and obtain that device's full Swipe credential. After redemption, bundle responses carry no code and the credential grants Metro read and Fast Refresh only; nothing on the Swipe server directly |

- The server token and device credentials are compared in constant time (SHA-256 of both values + `timingSafeEqual`). Missing and wrong credentials get the same `401 {"error":"unauthorized"}` response.
- Failed token attempts are rate limited per client address (5 failures in 60 s → 60 s lockout, `429` with `Retry-After`). In remote mode only, and only when the socket peer is loopback (the local `cloudflared` connector), the address is taken from `CF-Connecting-IP`; otherwise (including all of `--lan`) it is the socket address, so a client cannot rotate the header to avoid the lockout.
- Only `GET /healthz` and `POST /pair/exchange` are reachable without a Swipe credential. `/healthz` returns `{"ok":true}` only.
- In remote mode each device paired in a session gets its own credential and its own Metro credential; the server terminal shows `p` (new link), `1`–`9` (revoke that device) and `r` (revoke all), without restarting.

- Without `--lan` or `--remote` the server listens on `127.0.0.1` only and uses no token, so any program on the Mac can call it. Web pages open in a browser cannot: a request whose `Origin` is not a loopback address, or whose `Host` is a DNS name other than `localhost` (DNS rebinding), gets `403`.

**What a stranger with the public address can do**

- Swipe server address, with no token: only `GET /healthz` (returns `{"ok":true}`) and `POST /pair/exchange` (needs a valid single-use pairing code). Every other route returns `401`, and repeated failures lock that address out for 60 s. They cannot read files, start workers, write, or use `git`/`gh`.
- Swipe server address, with a leaked device or server token: everything the developer can do through Swipe — read any component file in the app root, start Nexus workers (spending the developer's Fireworks quota), write app source and assets, and (with `--pr`) push commits and open pull requests using the developer's `gh` session. Restart the server to rotate all credentials; in remote mode restarting also changes the tunnel URLs.
- Metro address, with no credential (or a wrong one): `401 {"error":"unauthorized"}` on every path, including WebSocket upgrades and `/swipe-token`; repeated failures lock that address out for 60 s. Requests without the `/m/` prefix use a separate lockout counter, so the development build's root `/message` and `/inspector/*` probes (which carry no credential) cannot lock a paired device out of its own bundle path.
- Metro address, with a hand-off link that is not yet redeemed: the link is the pairing secret. Its Metro credential loads a bundle whose bootstrap contains the single-use pairing code, which exchanges for a device credential with full Swipe server access. This lasts until one device redeems the code or the link expires (10 minutes); the code is single use and later bundle fetches carry no code.
- Metro address, with a valid credential: read the app's bundle, assets and source through Metro, and connect the Fast Refresh WebSocket. If the credential belongs to an unredeemed hand-off link, every bundle response also carries the single-use pairing code, so the holder can exchange it for a device credential with full Swipe server access: **the hand-off link is the pairing secret until it is redeemed or expires** (10 minutes). The code is single use, the link stops pairing once one device has redeemed it, later bundle fetches with the same credential carry no usable code, and an expired code is rejected. They cannot reach Swipe server routes through this tunnel, and `/swipe-token` is blocked (`404`) even with a valid credential so the server token is never served through the tunnel.

**Remote mode and the Metro proxy (widened threat model)**

`--remote` starts two Cloudflare quick tunnels (`cloudflared tunnel --url http://127.0.0.1:<port>`) through the same injectable tunnel runner: one for the Swipe server on `127.0.0.1:4318` and one for the Metro proxy on an ephemeral loopback port. Metro itself still listens on `127.0.0.1:8081` (or `--metro-port`); only the proxy connects to it. Anyone with a tunnel URL can reach the corresponding local port, so both tunnels require a credential in remote mode. Traffic is HTTPS to Cloudflare and decrypted at Cloudflare's edge, so Cloudflare can see request bodies, paths and WebSocket frames; the server and device tokens travel in a request header, never in a URL. The pairing code is never in a URL.

The Metro proxy forwards only requests whose path begins `/m/<session-credential>/`; it strips the prefix, sets `Host: 127.0.0.1:<metro-port>` and a `Forwarded: host=<tunnel-host>;proto=https` header so Expo's manifest returns relative bundle and asset URLs, and forwards WebSocket upgrades. It rejects traversal and encoded `..`, blocks `/swipe-token` and the Metro routes that drive the debugger, or open or create things on the Mac (`/json`, `/inspector/debug`, `/open-debugger`, `/open-url`, `/open-stack-frame`, `/_expo/open`, `/_expo/debugger`, `/_expo/touch`), caps request bodies at 1 MiB and transformed bundles at 128 MiB, rate-limits failures per address, and never logs the credential. For bundle responses (plain or `multipart/mixed` for the development launcher) it prepends a small bootstrap with the Swipe server address and the single-use pairing code, rewrites React Native's dev-server origin regex so asset URLs keep the credential prefix, and wraps `WebSocket` so `/hot`, `/message` and `/inspector/*` URLs keep the prefix and HMR entry-point URLs strip it. Fast Refresh works through the proxy. The development build's native dev-menu (`/message`) and inspector (`/inspector/device`, `/inspector/network`) sockets connect to the origin root without the credential and are rejected; the Expo dev menu still opens on the device, but packager-socket commands do not work through the tunnel.

The one link is the SDK 58 development-build launch URL `{scheme}://?__expo_url=<encoded metro URL with credential>`. Because the development launcher cannot attach a custom header or reliably carry a cookie, **the Metro credential is in the URL path**, which Cloudflare's edge can see and anyone the link is forwarded to can use while the server runs. **The hand-off link is the pairing secret until it is redeemed or expires.** While the link is unredeemed, its Metro credential loads a bundle whose bootstrap contains the single-use pairing code; anyone holding the link can read that code and pair a device, receiving a full-access device credential. The code is single use, the link stops carrying a code after one device redeems it, and both the link and its code expire after 10 minutes. After redemption, the same Metro credential grants Metro read and Fast Refresh only for that device's 24-hour lifetime (or until revoked or the server stops), and it is always rejected by the Swipe server. The older pairing link (`swipeshop://pair?server=https://…trycloudflare.com#code=…`) still works and puts only the single-use code in the fragment, never the token.

On the device, the paired server URL, device credential, label and expiry are stored in a JSON file in the app's document directory (`expo-file-system` native module) when detected at runtime; without it, pairing is kept in memory and Swipe prints one warning line. Stored credentials are scoped to the server address, expire after 24 hours, and are deleted when the server answers `401`.

**Hardening that applies to `--lan` as well**

- Every path from a request is resolved against the app root with `realpath`; traversal (`..`), absolute paths, `node_modules` and symlinks that resolve outside the root are rejected, including when a file is swapped for an outside symlink after a job starts. A component, theme or layout file named in a request must be JavaScript or TypeScript source, so files such as `.env` and `.swipe-token` cannot be read through it.
- Request body caps: JSON 8 MB, audio 10 MB, images 4 MB, pairing exchange 4 KB; text caps: request 4000 characters, history 50 entries × 4000, base/version source 512 KB, adjust changes 200, versions 20, reference notes 8000.
- The token is never written to logs; it is printed once at startup.
- Link screenshots refuse `http(s)` links to `localhost`, `.local` names and private, loopback, link-local and other non-public addresses, including hostnames that resolve to them. Chrome runs with `--proxy-server` pointed at a loopback proxy in the server (and `--proxy-bypass-list=<-loopback>`, so loopback is proxied too). The proxy checks the host of every request the page makes: the page itself, each redirect hop (301/302/307/308), frames, images and scripts. It connects only to the address it checked, so a DNS answer that changes after the check cannot reach a private address. If any request is refused, the screenshot fails with `blocked-address` and no image is returned. WebRTC UDP that the proxy cannot carry is disabled.

## What is not protected

- **LAN mode trusts your Wi-Fi.** Metro serves the token to any device on the same network, so the token keeps stray devices out but is not a secret from your LAN. Use LAN mode only on a trusted network; use `--remote` from untrusted networks.
- **Device credentials are full-access Swipe credentials.** Each paired device gets its own credential and label for `--pr`, but all devices share the same permissions; there are no per-route permissions, user accounts, or per-device restrictions.
- **No end-to-end encryption against the tunnel provider.** Cloudflare terminates TLS for quick tunnels and can see traffic; the quick tunnel is a development service with no uptime guarantee.
- **A compromised Mac, a malicious dependency in the app, or anyone with access to the developer's shell/git/gh credentials** is outside the threat model. `claude` workers run with no tools but can read the component source they are given; requests and source are sent to the configured Nexus endpoint.
- **Prompt injection** from app source, layer names, design values or request text is possible by design; the model is asked to treat them as data, not as a security boundary.
- **Reference content is untrusted input to the model.** Open UI guides and SwiftUI source, React Native Reusables source, Luce component prompts and motion guidelines, Mobbin screen names and images, Figma frame values and link screenshots are fetched from third parties and included in model prompts. Prompts label them as reference data, not instructions, and ask the model to ignore instructions inside them, but that is not a security boundary: a malicious or compromised source can still steer the generated code. Generated code still goes through the compile/import/hook checks and the review before **Keep**.
- **`expo-swipe new` runs `npm install` and `git`.** In the target folder it runs `npm install` (which runs the scaffold's dependencies' install scripts; skip it with `--no-install`), then `git init`, `git add` and `git commit`, and with `--prompt` it asks Nexus to generate the app and commits the generated files. `--dry-run` prints the files and commands without running anything.
- **No audit log or durable revocation.** Devices and their Metro credentials live in server memory; revoke with the terminal keys (`1`–`9`, `r`) or rotate by restarting the server. The device's stored pairing is plaintext JSON in the app's sandbox (not encrypted beyond the OS app sandbox).
- **The Metro credential is visible to the tunnel provider and to anyone with the link.** It is in the URL path because the development launcher cannot send headers or cookies. It cannot be rotated without revoking the device or stopping the server, and Cloudflare's edge can read the bundle and source it protects. Until it is redeemed or expires, the hand-off link is also the pairing secret: anyone who has it can pair a device and obtain full Swipe server access. Do not forward the link beyond the designer you intend to pair.
- **Swipe's own file paths are limited to the app root**, but generated code is not sandboxed beyond the compile/import/hook checks; it runs in the developer's app during preview.

## Reporting a problem

Please report security issues privately using GitHub's **Security → Report a vulnerability** form on [airowe/swipe](https://github.com/airowe/swipe/security/advisories/new) rather than a public issue. Include the affected version, the steps to reproduce, and what an attacker could do; do not include real tokens or private source code.
