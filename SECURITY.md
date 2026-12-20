# Security

Swipe is a local development tool. While it is running, its server can read and rewrite your app's source files, run `claude` workers, call `git` and `gh`, and (in remote mode) is reachable from the internet through a tunnel. Treat its token like a password for your project.

## Threat model (short form)

**What the server exposes**

| Route | Auth | What it does | Trusts from the request |
| --- | --- | --- | --- |
| `GET /healthz` | none | Returns `{"ok":true}` only | nothing |
| `POST /pair/exchange` | one-time pairing code | Exchanges a code for the server token | `code` (JSON body, 4 KB cap) |
| `GET /health` | token | Pool warm/total status | nothing |
| `POST /redesign` | token | Reads a component file, starts Nexus workers | `relativeFile`, component name, signature, allowed imports, request text, history, versions, image, reference notes |
| `GET /jobs/:id` | token | Polls a running job | job id |
| `POST /keep` | token | Writes the component file (+ optional image asset) or app files, runs `git diff`, and in pull request mode commits/pushes/opens a PR | job id, version index |
| `POST /adjust/inspect` | token | Reads a component file's styles | `relativeFile`, name |
| `POST /adjust/preview` | token | Applies style/reorder edits in memory and compiles | `relativeFile`, name, signature, allowed imports, changes, base source |
| `POST /adjust/keep` | token | Writes style/reorder edits (Nexus fallback for non-literals) | same as preview |
| `POST /delete` | token | Removes a component's usages from its parent file | `relativeFile`, name |
| `POST /app/inspect` | token | Finds the theme and root layout files | nothing |
| `POST /app/theme` | token | Starts Nexus workers for four themes | `relativeFile` |
| `POST /app/navigation` | token | Starts Nexus workers for four layouts | `relativeFile`, name, allowed imports |
| `POST /transcribe` | token | Runs `whisper-cli` on uploaded audio (10 MB cap) | audio bytes + content type |
| `POST /screenshot` | token | Runs headless Chrome on a link, or fetches a Figma frame through `api.figma.com` | `url` |

**Token today**

- 192 bits from `crypto.randomBytes(24)` as 48 hex characters, generated at start when `--lan` or `--remote` is on.
- Written to `.swipe-token` (or `--token-file`), printed once at startup, and in LAN mode served to the app by Metro's `/swipe-token` route.
- Sent by the app as `x-swipe-token` on every request; compared in constant time (SHA-256 of both values + `timingSafeEqual`). Missing and wrong tokens get the same `401 {"error":"unauthorized"}` response.
- Failed token attempts are rate limited per client address (5 failures in 60 s → 60 s lockout, `429` with `Retry-After`). Behind a tunnel the address is taken from `CF-Connecting-IP`; on a LAN it is the socket address.
- Only `GET /healthz` and `POST /pair/exchange` are reachable without the token.

**What a stranger with the public address can do**

- With no token: only `GET /healthz` (returns `{"ok":true}`) and `POST /pair/exchange` (needs a valid single-use pairing code). Every other route returns `401`, and repeated failures lock that address out for 60 s. They cannot read files, start workers, write, or use `git`/`gh`.
- With a leaked token: everything the developer can do through Swipe — read any component file in the app root, start Nexus workers (spending the developer's Fireworks quota), write app source and assets, and (with `--pr`) push commits and open pull requests using the developer's `gh` session. Restart the server to rotate the token; in remote mode restarting also changes the tunnel URL.

**Remote mode**

`--remote` starts a Cloudflare quick tunnel (`cloudflared tunnel --url http://127.0.0.1:4318`) through the injectable tunnel runner. The server itself still listens on `127.0.0.1`; only `cloudflared` connects to it. Anyone with the tunnel URL can reach the server, so the token is always required in remote mode. Traffic is HTTPS to Cloudflare and decrypted at Cloudflare's edge before being forwarded to the local tunnel, so Cloudflare can see request bodies (including source code and requests); the token travels in a request header, never in a URL.

Pairing avoids putting the token in a link: the server prints a QR/link with a single-use, 10-minute pairing code in the URL fragment (`swipeshop://pair?server=https://…trycloudflare.com#code=…`). The app reads the fragment locally, sends the code in a JSON `POST /pair/exchange` body, and receives the token in the response body. Pairing codes are 128-bit random values, stored hashed, single-use, and rate limited on failure. The pairing link never contains the token.

**Hardening that applies to `--lan` as well**

- Every path from a request is resolved against the app root with `realpath`; traversal (`..`), absolute paths, `node_modules` and symlinks that resolve outside the root are rejected, including when a file is swapped for an outside symlink after a job starts.
- Request body caps: JSON 8 MB, audio 10 MB, images 4 MB, pairing exchange 4 KB; text caps: request 4000 characters, history 50 entries × 4000, base/version source 512 KB, adjust changes 200, versions 20, reference notes 8000.
- The token is never written to logs; it is printed once at startup.

## What is not protected

- **LAN mode trusts your Wi-Fi.** Metro serves the token to any device on the same network, so the token keeps stray devices out but is not a secret from your LAN. Use LAN mode only on a trusted network; use `--remote` from untrusted networks.
- **The token is a full-access credential.** There are no per-route permissions, user accounts, or separate identities for multiple designers.
- **No end-to-end encryption against the tunnel provider.** Cloudflare terminates TLS for quick tunnels and can see traffic; the quick tunnel is a development service with no uptime guarantee.
- **A compromised Mac, a malicious dependency in the app, or anyone with access to the developer's shell/git/gh credentials** is outside the threat model. `claude` workers run with no tools but can read the component source they are given; requests and source are sent to the configured Nexus endpoint.
- **Prompt injection** from app source, layer names, design values or request text is possible by design; the model is asked to treat them as data, not as a security boundary.
- **No audit log or token revocation API.** Rotate by restarting the server.
- **Swipe's own file paths are limited to the app root**, but generated code is not sandboxed beyond the compile/import/hook checks; it runs in the developer's app during preview.

## Reporting a problem

Please report security issues privately using GitHub's **Security → Report a vulnerability** form on [airowe/swipe](https://github.com/airowe/swipe/security/advisories/new) rather than a public issue. Include the affected version, the steps to reproduce, and what an attacker could do; do not include real tokens or private source code.
