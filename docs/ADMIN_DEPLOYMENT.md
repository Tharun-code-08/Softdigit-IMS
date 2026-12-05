# Platform admin (#163)

The existing JWT/MFA login and server PlatformAdminGuard protect `/api/v1/platform/*`.
The admin UI uses a separate sessionStorage session and rejects non-platform admins.
Tenant search, cursor pagination, subscription badges and tenant detail reuse the production APIs.

## Development and validation

`npm run dev` starts API (3000), web (5200), admin (5300).
`npm run dev:admin` runs admin independently. Root `npm run build` uses Turborepo;
admin build runs TypeScript and Vite. CI also runs admin tests and lint.

## Production at /admin on the app host

`scripts/deploy.sh` copies `apps/admin/dist` into `apps/web/dist/admin/` after the build,
so the app host serves the console at `https://<app host>/admin/` with no nginx change.
The build uses relative asset URLs and hash routes (`/admin/#/tenants`), so nginx's
existing `try_files $uri $uri/ /index.html` serves it and deep links survive a reload.

Who gets in is decided only by the API: `PLATFORM_ADMIN_EMAILS` (comma-separated, in the
production API's environment; restart PM2 with `--update-env` after changing it). The
console sets `isPlatformAdmin` from that list and `PlatformAdminGuard` checks it on every
`/api/v1/platform/*` route.

The console has no sign-in page. With no console session in the tab it calls
`POST /api/v1/auth/refresh` once, with the main app's shared cookie and the CSRF
double-submit (once, because the refresh cookie rotates). If the account signed in to
SoftDigit in that browser is allowlisted, the dashboard opens; anyone else (another account,
nobody signed in, a session still in setup, or a failed check) gets a generic 403 page with
no sign-in. A non-admin's token is never stored. There is no sign-out in the console: it
follows the SoftDigit session. The web app's `/admin/*` route does a full page load into the
console, and shows a notice instead of reloading again when the server answers with the web
app (console not installed).

Because cookies are per host, the console finds no session on a separate admin subdomain and
shows the 403 page to everyone there: `/admin` on the app host is the way in.

## Production subdomain

Production continues to release from `main` after CI Quality Gate, as the existing
API workflow requires. Merging into `deploy` does not promote production by itself.
The deployment workflow builds and validates the admin, saves an artifact, then
publishes a versioned static release on the existing VPS and checks HTTPS.

Before the first production deployment:

1. Point the desired admin DNS hostname to the production VPS.
2. Provision its Let's Encrypt certificate under `/etc/letsencrypt/live/<hostname>/`.
3. Set GitHub production environment variable `ADMIN_HOSTNAME` to that hostname.
4. Ensure the deploy account can install the nginx configuration and reload nginx.

The nginx template serves SPA deep links and proxies `/api/` to the existing
production API on 3001, avoiding cross-origin token/cookie configuration. It uses
the same pinned SSH credentials as the API deploy. Missing hostname/certificate
causes deployment to fail visibly. DNS and certificates are external prerequisites;
the repository does not contain credentials to provision them automatically.
