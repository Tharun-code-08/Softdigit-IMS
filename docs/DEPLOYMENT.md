# Production Deployment

## Production layout

| Component | Production value |
|---|---|
| Checkout | `/opt/Inventory-control-prod` |
| Deploy script | `scripts/deploy.sh prod` |
| PM2 process | `retail-ims-prod` |
| API port | `3001` |
| Liveness | `http://127.0.0.1:3001/api/v1/health` |
| Readiness | `http://127.0.0.1:3001/api/v1/health/ready` |
| PostgreSQL | Docker container, host port `5433` |
| Redis | `127.0.0.1:6379` |

Staging uses a separate checkout, PM2 process, and API port. Do not copy
staging commands into production procedures.

## Automated deployment

The `Deploy to Production` workflow runs only after the CI Quality Gate succeeds
for a push to this repository's `deploy` branch. It deploys that exact commit,
runs `scripts/deploy.sh prod`, applies Prisma migrations, restarts PM2, and
verifies local health, readiness, deployed commit identity, and (when
configured) the public HTTPS endpoint.

The deployment script rolls code and builds back if a deploy fails. Database
migrations are not rolled back; migrations must be backward compatible.

After migrations and before the restart, the deploy runs the configuration
compatibility preflight (`npm run config:preflight -w apps/api`). If the new
release cannot read a tenant's active configuration or run a workflow version in
use, the deploy stops and the old release keeps serving. See
`docs/config-compatibility.md`; `CONFIG_PREFLIGHT=warn` reports without stopping.

## GitHub Actions configuration

Configure these values under **Settings → Secrets and variables → Actions**.
Production-scoped secrets belong to the `production` environment.

| Secret / variable | Purpose |
|---|---|
| `DEPLOY_KEY` | Private SSH key used by GitHub Actions to connect to the VPS. |
| `DEPLOY_HOST` | VPS hostname or IP address. |
| `DEPLOY_USER` | SSH account used for deployment. |
| `DEPLOY_HOST_KNOWN_KEY` | Pinned `known_hosts` entry for the VPS. Required; there is no trust-on-first-use fallback. |
| `PRODUCTION_URL` (variable) | Public HTTPS base URL for post-deploy verification. |

The public half of `DEPLOY_KEY` must be authorized for `DEPLOY_USER` on the
VPS. Keep VPS-to-GitHub repository access separate from the GitHub Actions
SSH key. Never print, copy into documentation, or reuse a private key as a
public-key setup step.

### Pin the VPS host key

Obtain the VPS host-key fingerprint from the VPS provider console or another
trusted administrative channel. From a trusted machine, collect the matching
key for the deployment hostname:

```bash
ssh-keyscan -H -t ed25519 <deploy-host>
```

Compare the returned key fingerprint with the trusted provider fingerprint
before saving the full `known_hosts` line as `DEPLOY_HOST_KNOWN_KEY`. Do not
trust `ssh-keyscan` output without that independent comparison. If the VPS
host key changes, verify the rotation out of band before updating the secret.

Deployments intentionally fail before connecting when the host-key secret is
missing. Add and verify it before expecting a production deploy to pass.

## Verify production

On the VPS:

```bash
cd /opt/Inventory-control-prod
pm2 status
pm2 describe retail-ims-prod
curl -fsS http://127.0.0.1:3001/api/v1/health
curl -fsS http://127.0.0.1:3001/api/v1/health/ready
nginx -t
```

The health endpoint should return `status: "ok"` and readiness should return
`database: "connected"`. Check the public URL and deployed commit in the
workflow's post-deployment verification step.

## Before the products tenant-key contract step (#241)

Products gained an owning company in two steps. The expand step added a nullable `products.company_id` and backfilled it. The contract step makes it required, makes product codes unique per company instead of globally, and adds row-level security to `products`. Every product must have one owner, stocked only by that owner, before the contract step ships. Otherwise another company would lose sight of the product its stock rows point to.

Run the read-only check against a staging copy of production, then against production before that deploy:

```bash
DATABASE_URL=... npm run products:tenant-check -w apps/api
DATABASE_URL=... npm run products:tenant-check -w apps/api -- --json report.json
```

It lists each product that blocks the contract step, and exits 1 while there is any:
- **Stocked by more than one company, with no owner.** Split it into one product per company, or move the plants.
- **No owner yet.** For a product stocked by a single company, re-run `SELECT * FROM products_backfill_company_id();`. Otherwise set `company_id` by hand, or delete the product if it is unused.
- **Owned by one company, stocked by another.** Give the other company its own product, or move the plants.

Apply the contract step only once it prints `Ready`.

## Rotating the secret vault master key

Tenant secrets (#195) are sealed under a master key from `SECRET_VAULT_KEYS`, and new ones under `SECRET_VAULT_ACTIVE_KEY`. Each secret records which key sealed it, so old and new keys can be configured side by side.

1. **Add the new key without activating it.** Generate it with `openssl rand -base64 32` and append `<id>:<key>` to `SECRET_VAULT_KEYS`. Leave `SECRET_VAULT_ACTIVE_KEY` as it is, and deploy. Every instance must be able to open secrets under the new key before any instance writes one.
2. **Activate it.** Set `SECRET_VAULT_ACTIVE_KEY=<new id>` and deploy. New and rotated secrets are now sealed under it, and existing ones still open with the old key.
3. **Re-wrap.** With the same two variables, run:
   ```bash
   DATABASE_URL=... npm run vault:rewrap -w apps/api
   ```
   It re-seals every secret under another key with a fresh data key. A secret's value never changes and is never printed. Each re-wrap is audited for the secret's company as `SECRET_REWRAPPED`. A secret a tenant rotates while this runs is left alone, because that write already used the active key.
4. **Check, then remove the old key.** Run `npm run vault:rewrap -w apps/api -- --check`, which reports how many secrets each key holds and exits 1 if any is under a key other than the active one. Once it passes, remove the old key from `SECRET_VAULT_KEYS` and deploy. Never remove a key that still holds secrets: they could no longer be opened.

## Troubleshooting and rollback

1. Read the failed GitHub Actions step and `pm2 logs retail-ims-prod --lines 100`.
2. Check local health and readiness before restarting or changing services.
3. The deploy script automatically restores the prior code and built assets
   when its deploy steps fail. Confirm health after the rollback.
4. Do not run `git reset --hard` manually on production or attempt to undo an
   applied migration without a reviewed recovery plan.
5. If the database migration failed or is incompatible, stop further deploys,
   take a database backup, and follow the database recovery guide with the
   database owner.

Never test rollback by pushing intentionally broken code to production. Test
deployment and migration behavior in staging or CI.
