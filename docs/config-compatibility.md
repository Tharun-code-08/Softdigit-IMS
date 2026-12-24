# Configuration compatibility across releases (E24, #202)

Each published tenant configuration is an immutable snapshot (`config_versions`). Workflow versions are immutable too, and running dunning threads stay pinned to the version they started on. A new release reads what earlier releases stored, and after a rollback an older release reads what a newer one stored. This page covers how that works, how to check it before a deploy, and the rules for changing the format.

## What a release does with stored configuration

Every read of a stored snapshot goes through `readSnapshot` (`apps/api/src/common/config/config-compatibility.ts`). This covers requests, rollback, export, diff and the version views.

1. **Upgrade the schema.** Older snapshot schemas are upgraded in memory by the migrations in `snapshot-migrations.ts`. The stored row is never changed. The next publish writes the current schema.
2. **Reconcile with this release's module registry.** Stored values that no longer fit are replaced, one by one, and the rest is kept:
   - A field a release dropped from a module's customizable fields is removed from `mandatoryFields`/`hiddenFields`.
   - A field that has become mandatory is shown, not hidden.
   - A setting this release does not have is ignored. An invalid label falls back to the standard name.
   - A module that can no longer be disabled is turned on.
   - A custom field this release cannot use is hidden; its stored values are kept.
   - A module added since takes its defaults, and one removed is ignored. These two are notes, not issues: nothing a tenant set changes.

The result has one of four statuses:

| Status | Meaning |
|---|---|
| `compatible` | Current schema; every value valid here |
| `migrated` | Older schema, upgraded in memory, nothing lost |
| `degraded` | Readable, but some values were replaced as listed. Publish a corrected version to make it permanent |
| `incompatible` | Cannot be read: written by a **newer** release, **older** than this release supports, or malformed |

A workflow version is `incompatible` when it uses an action or condition this release does not have. Running threads skip that step. It is `degraded` when its parameters break a contract (see `docs/workflow-engine/connectors.md`).

## Rollback after an upgrade

Release N+1 may publish snapshots in a schema that release N cannot read. If the app is then rolled back to N:

- **Requests:** N serves each affected tenant the **newest version it can read**, instead of failing every request. This is logged and counted in `config_snapshot_incompatible_total{reason="TOO_NEW"}`. A tenant with no readable version fails closed; defaults are never served.
- **Publishing:** still works on N. It compiles from the drafts, and the new version becomes active.
- **Restoring and exporting:** rollback to, export of, and diff with a version N cannot read return **422 `CONFIG_INCOMPATIBLE`**, with what to do. Rollback to a `degraded` version works and returns `warnings` listing what was replaced. The audit entry records them too.
- **Import:** a file from an older release is upgraded. One from a newer release, or one older than this release supports, is refused with 422 `CONFIG_INCOMPATIBLE`.

Rolling back with Redis shared between releases is safe: Redis caches the snapshot exactly as stored, and each release reads it its own way.

Each published version records the release that published it (`app_version`): `APP_VERSION`, plus the short commit when `deploy.sh` exports `APP_COMMIT_SHA`. The platform version list shows it, together with `readable` (whether this release can roll back to or export that version). `GET /platform/tenants/:id/versions/:v` includes the full compatibility report.

## Before a deploy: the preflight

```bash
DATABASE_URL=... npm run config:preflight -w apps/api
DATABASE_URL=... npm run config:preflight -w apps/api -- --json preflight.json --strict
```

Run it from the release about to be deployed, against the database it will serve. It checks every company's active configuration and every workflow version in use, and prints:
- the release and the snapshot schemas it reads;
- counts by status;
- published versions by schema;
- each tenant and workflow version that is `degraded` or `incompatible`, with the issues and what to do.

It exits **1** if anything is `incompatible` (with `--strict`, also if anything is `degraded`).

- **`scripts/deploy.sh`** runs it after migrations (it reads the new schema) and before the restart. A failure stops the deploy and the old release keeps serving. `CONFIG_PREFLIGHT=warn` reports without stopping, as an operator's explicit decision.
- **CI** (`ci-local.sh`, `integration-tests.yml`) runs it on the freshly seeded database, so a release that cannot read its own seed fails there.
- **Platform admins** get the same report from `GET /platform/config/compatibility`.

## Changing the snapshot format

1. **Bump the schema.** Increase `CONFIG_SNAPSHOT_SCHEMA_VERSION` (`config-snapshot.ts`), and add a migration `{ from: N, up }` to `SNAPSHOT_MIGRATIONS` that turns schema N into N+1 without mutating its input.
2. **Add a fixture.** Add the old shape to `apps/api/src/common/config/snapshot-fixtures/` and its expected result to `config-compatibility.spec.ts`. CI then proves the old shape still reads.
3. **Mind rollback.** Release N cannot read N+1 snapshots. That is why N serves the newest version it can read. Do not make the previous release unable to *run* by changing the database in a non-backward-compatible way; migrations stay backward compatible (`docs/DEPLOYMENT.md`).
4. **Deprecation:** raise `MIN_SUPPORTED_SNAPSHOT_SCHEMA_VERSION` only in a release whose preflight shows no active configuration below the new minimum. Older historical versions can then no longer be rolled back to or exported; the preflight shows how many there are.

## Changing the module registry

You don't need a migration for these. Reconciliation covers them, and the preflight lists the tenants affected before the release ships:
- adding a module, a customizable field or a setting;
- removing one;
- making a field mandatory.

Making a module always-on needs a small one. Reconciliation turns the module on in published versions, but drafts (`tenant_module_configs`) are compiled as they are, and an "off" in one refuses every later publish of its company. The migration sets `enabled` to NULL there, as `20270721010000_notifications_always_on` does. An exported file with the module off is refused on import, with the reason: change it to on in the file.

Otherwise, add a migration only when a stored value should be *moved* rather than dropped, for example a renamed field whose tenants should keep it mandatory.

## Not covered here

Historical **documents** (PDFs with a branding snapshot) have their own versioning. This page is about tenant configuration and workflows.
