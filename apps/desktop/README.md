# Desktop app (Tauri)

A Windows, macOS and Linux app that wraps the web app (`apps/web`). There is no
separate UI: every screen, permission check and feature comes from the web
bundle, so a change to the web app reaches the desktop app on its next build.

Users sign in with the same email and password as on the web and mobile apps.

## How sign-in works

The desktop window runs on `http://tauri.localhost` (Windows) or
`tauri://localhost` (macOS/Linux), which is a different site from the API, so
the browser's httpOnly refresh cookie is not dependable there. Instead the
desktop app uses the same token routes as the Expo app:

| Web page calls | Desktop app sends | 
| --- | --- |
| `POST /auth/login` | `POST /auth/mobile/login` |
| `POST /auth/mfa/login/verify` | `POST /auth/mobile/mfa/login/verify` |
| `POST /auth/refresh` | `POST /auth/mobile/refresh` (token in body) |
| `POST /auth/logout` | `POST /auth/mobile/logout` (token in body) |

The rewrite lives in `apps/web/src/platform/desktop.ts` and only runs inside
Tauri. The refresh token is kept in the OS credential store (Windows Credential
Manager, macOS Keychain, Secret Service on Linux) through the Rust commands in
`src-tauri/src/lib.rs`, never in localStorage. The API allows the Tauri origins
in CORS (`apps/api/src/main.ts`).

## Prerequisites (once per machine)

1. Node 22 and the repo dependencies (`npm install` at the repo root).
2. Rust: install from <https://rustup.rs>.
3. Platform build tools:
   - **Windows:** Microsoft C++ Build Tools ("Desktop development with C++")
     and WebView2 (preinstalled on Windows 10/11).
   - **macOS:** Xcode Command Line Tools (`xcode-select --install`).
   - **Linux:** see <https://v2.tauri.app/start/prerequisites/#linux>.

## Links, printing and downloads

The window has no tabs and the WebView drops pop-ups and `mailto:`/`tel:`
navigations, so `apps/web/src/platform/desktop.ts` (`installDesktopShell`)
routes them:

| Clicked | Desktop app does |
| --- | --- |
| Link to another site (any target) | Opens in the system browser (`tauri-plugin-opener`) |
| `mailto:` / `tel:` link | Opens the mail app / dialer |
| App page with `target="_blank"` or `window.open` | Opens in place |
| `<a download>`, `blob:` / `data:` link | Left to the WebView (downloads save to the Downloads folder) |

Printing (`apps/web/src/lib/print-html.ts`) uses a hidden iframe instead of a
pop-up, and opens the normal Windows print preview. WebView2 only allows
`print()` after a real user click.

Links people share outside the app (the supplier portal link) use the hosted
web app's address (`VITE_APP_URL`, default `https://app.softdigitconsulting.com`),
not `tauri.localhost`.

## Debugging the packaged app

WebView2 accepts Chromium flags through an environment variable, so a release
build can be inspected with DevTools or driven over CDP:

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
& "$env:LOCALAPPDATA\Softdigit IMS\retail-ims-desktop.exe"
# then open http://127.0.0.1:9333/json
```

## Run and build

From the repo root:

```bash
npm run dev:api        # local API on :3000 (plus Postgres/Redis, see the main README)
npm run dev:desktop    # starts the web dev server and opens the desktop window
npm run build:desktop  # installers in apps/desktop/src-tauri/target/release/bundle
```

`dev:desktop` loads the Vite dev server, so API calls go through its `/api`
proxy to your local API. `build:desktop` bundles `apps/web` with
`vite build --mode desktop`, which points at `https://api.softdigitconsulting.com`.
To build against another API, set `DESKTOP_API_URL` first.

App icons are generated from the web favicon with `npm run icons --workspace=desktop`.

## Known limits (v1)

- Sign-up, invite acceptance and password reset finish with a short-lived
  session only (those routes still issue cookies). The user signs in again
  once it expires. Native variants of those routes would fix this.
- "Remember this device" for MFA is not offered on desktop.
- Google sign-in, Google Analytics and the cookie banner are not shown in the desktop window.
- Downloads, links and printing are verified on Windows only; check them on
  macOS before shipping there.
- Installers are unsigned. Code signing (Windows Authenticode, Apple notarization)
  and auto-update are not set up yet.
