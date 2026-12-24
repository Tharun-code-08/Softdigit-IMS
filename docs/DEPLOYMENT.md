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

## Database roles

PostgreSQL row-level security is the database half of tenant isolation, and it
does not apply to superusers or roles with `BYPASSRLS`. The Docker container's
`retail` user is a superuser, so the API must not connect as it. At startup the
API logs an error when its role bypasses RLS.

Create an app role once (as `retail`), owned objects staying with `retail`:

```sql
CREATE ROLE retail_app LOGIN PASSWORD '<random>' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE retail_ims TO retail_app;
GRANT USAGE ON SCHEMA public TO retail_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO retail_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO retail_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO retail_app;
-- Tables and sequences that later migrations (run as retail) create:
ALTER DEFAULT PRIVILEGES FOR ROLE retail IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO retail_app;
ALTER DEFAULT PRIVILEGES FOR ROLE retail IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO retail_app;
ALTER DEFAULT PRIVILEGES FOR ROLE retail IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO retail_app;
```

Then in `apps/api/.env`:

```
DATABASE_URL=postgresql://retail_app:<random>@127.0.0.1:5433/retail_ims
MIGRATION_DATABASE_URL=postgresql://retail:<owner password>@127.0.0.1:5433/retail_ims
```

`scripts/migrate-deploy.sh` migrates with `MIGRATION_DATABASE_URL` when it is
set. Check the switch with `psql "$DATABASE_URL" -tAc "SELECT count(*) FROM companies"`:
it must print `0` (no tenant context, so RLS hides every row). Try it on
staging first, and keep the old `DATABASE_URL` at hand to switch back.

### Connection pool size

Each API process keeps at most `DATABASE_POOL_MAX` connections to Postgres
(default 10). Every running transaction holds one, and a transaction that waits
more than about 2 seconds for a free one fails with "Unable to start a
transaction in the given time". The request gets a 500, and a best-effort audit
entry for it is lost. With 10, twenty orders confirmed at the same moment
already hit this.

Prisma 7 talks to Postgres through `pg`, so the old `?connection_limit=` in
`DATABASE_URL` does nothing; set `DATABASE_POOL_MAX` in `apps/api/.env`
instead. Keep the total under Postgres's limit, leaving room for migrations,
`psql` and backups:

```
psql "$DATABASE_URL" -tAc "SHOW max_connections"   # usually 100
```

For example, prod and staging on one Postgres with `max_connections = 100`:
`DATABASE_POOL_MAX=30` each uses at most 60. Restart the process after changing it
(`pm2 restart retail-ims-prod --update-env`).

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

The contract step is migration `20261112120000_products_tenant_contract`. It checks the same conditions itself and refuses to apply (`#241 contract step refused: N product(s) have no company, M are stocked by a company other than their owner`) while any remain, so a deploy that reaches it too early fails at the migration, before the restart, and `deploy.sh` rolls the code back. Nothing is applied, but Prisma records the attempt as failed and refuses later deploys (`P3009`) until it is cleared: fix the products, then run `npx prisma migrate resolve --rolled-back 20261112120000_products_tenant_contract` in `apps/api` and deploy again. It also drops `products_backfill_company_id()`, so fix unowned products before it runs.

What changes once it is applied:
- `products.company_id` is `NOT NULL`, with an `ON DELETE RESTRICT` foreign key: a company that still has products can't be deleted.
- Product codes are unique per company (`products_company_id_product_code_key`) instead of across all tenants.
- `products`, `product_barcodes` and `product_specifications` have forced RLS. Queries outside a tenant context need explicit system access, as for the other tenant tables.

### Rolling back the products tenant-key contract step

Code that expects per-company codes still works on the old schema, so a rollback is database-only. Run it as the migration owner, then revert the commit:

```sql
BEGIN;
-- Re-adding the foreign key validates rows against companies, which has forced RLS.
SELECT set_config('app.allow_unscoped_access', 'true', true);
-- Row-level security off again.
DROP POLICY IF EXISTS rls_product_specifications_company ON product_specifications;
DROP POLICY IF EXISTS rls_product_barcodes_company ON product_barcodes;
DROP POLICY IF EXISTS rls_products_company ON products;
ALTER TABLE product_specifications NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY;
ALTER TABLE product_barcodes NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY;
ALTER TABLE products NO FORCE ROW LEVEL SECURITY, DISABLE ROW LEVEL SECURITY;
-- Global codes again. Fails if two companies now share a code: rename one first.
DROP INDEX products_company_id_product_code_key;
CREATE UNIQUE INDEX products_product_code_key ON products (product_code);
CREATE INDEX products_company_id_idx ON products (company_id);
-- Nullable owner, ON DELETE SET NULL, as after the expand step.
ALTER TABLE products DROP CONSTRAINT products_company_id_fkey;
ALTER TABLE products ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE products ADD CONSTRAINT products_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL ON UPDATE CASCADE;
DELETE FROM _prisma_migrations WHERE migration_name = '20261112120000_products_tenant_contract';
COMMIT;
```

`products_backfill_company_id()` isn't restored. Every product already has an owner, and new products get one on create. To bring it back anyway, re-run its `CREATE FUNCTION` from `20261104220000_product_company_id`.

## Rotating the secret vault master key

Tenant secrets (#195), webhook signing secrets, the bank and ID numbers of staff, and the keys of the check-in photos are sealed under a master key from `SECRET_VAULT_KEYS`, and new ones under `SECRET_VAULT_ACTIVE_KEY`. Each secret records which key sealed it, so old and new keys can be configured side by side.

1. **Add the new key without activating it.** Generate it with `openssl rand -base64 32` and append `<id>:<key>` to `SECRET_VAULT_KEYS`. Leave `SECRET_VAULT_ACTIVE_KEY` as it is, and deploy. Every instance must be able to open secrets under the new key before any instance writes one.
2. **Activate it.** Set `SECRET_VAULT_ACTIVE_KEY=<new id>` and deploy. New and rotated secrets are now sealed under it, and existing ones still open with the old key.
3. **Re-wrap.** With the same two variables, run:
   ```bash
   DATABASE_URL=... npm run vault:rewrap -w apps/api
   ```
   It re-seals every secret under another key with a fresh data key. A secret's value never changes and is never printed. Each re-wrap is audited for the secret's company as `SECRET_REWRAPPED` (check-in photos: one line per company with the number of photos; the photo files do not change). A secret a tenant rotates while this runs is left alone, because that write already used the active key.
4. **Check, then remove the old key.** Run `npm run vault:rewrap -w apps/api -- --check`, which reports how many secrets each key holds and exits 1 if any is under a key other than the active one. Once it passes, remove the old key from `SECRET_VAULT_KEYS` and deploy. Never remove a key that still holds secrets: they could no longer be opened.

## Troubleshooting and rollback

**The deploy stops at the build step with `FATAL ERROR ... heap out of memory` (exit 134).** The API compile has outgrown its build heap. `deploy.sh` builds with `BUILD_HEAP_MB` (4608 MB by default; 3072 ran out on 2026-12-18) and rolls the code back by itself; no migration has run at that point. Retry with a larger value, for example `BUILD_HEAP_MB=6144 DEPLOY_SHA=<sha> ./scripts/deploy.sh prod`, but only while the server has the memory and swap for it (the script warns when it does not), and raise the default in the script in a pull request when the need is lasting.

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
