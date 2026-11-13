# Platform admin (#163)

The existing JWT/MFA login and server PlatformAdminGuard protect `/api/v1/platform/*`.
The admin UI uses a separate sessionStorage session and rejects non-platform admins.
Tenant search, cursor pagination, subscription badges and tenant detail reuse the production APIs.

## Development and validation

`npm run dev` starts API (3000), web (5200), admin (5300).
`npm run dev:admin` runs admin independently. Root `npm run build` uses Turborepo;
admin build runs TypeScript and Vite. CI also runs admin tests and lint.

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
