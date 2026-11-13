# E18 (#196) — Declarative Tenant Extension Framework

**Date:** 2026-11-13
**Status:** Implemented on `feature/e18-declarative-tenant-extensions`

An extension is a versioned JSON manifest that adds industry-specific entities,
screens, fields, menu entries, permissions, actions and workflows to one tenant,
without forking the application. It is data, never code: every declaration is
checked against an allowlist in this repository, and everything it does at
runtime goes through existing services, guards and the tenant's RLS context.

---

## 1. What already existed and is reused

| Need | Reused | Where |
|---|---|---|
| Tenant isolation | `TenantContext`, `TenantRlsInterceptor`, the RLS-aware `PrismaService`, fail-closed `company_id` policies | `common/tenant/*`, `prisma/prisma.service.ts` |
| Tenant admin authorization | `RolesGuard` + `@Roles(OWNER, ADMIN)`, `@RequiresModule('settings')` | same pattern as `settings/document-series` |
| User authorization | Effective role permissions on `RequestUser.permissions` (`resource:action`) | `common/auth/role-permissions.ts`, `PermissionsGuard` |
| Module availability | Published config (`ConfigResolverService.resolve`), `MODULE_REGISTRY`, `planAllowsFeature` | `common/config/*` |
| Config schema versioning | `SNAPSHOT_POLICY` (reads schema `minSupported..current`), `releaseInfo()` / `APP_VERSION` | `common/config/snapshot-migrations.ts`, `config-compatibility.ts` |
| Field vocabulary and value validation | `CUSTOM_FIELD_TYPES`, `customFieldShapeIssues`, `resolveCustomFieldWrite` | `common/config/custom-fields.ts`, `custom-field-values.ts` |
| Navigation | `GET /me/config` sidebar (server-filtered) → `sectionsFromMeConfig` in web | `modules/me-config`, `apps/web/src/lib/sidebar-navigation.ts` |
| Forms | `CustomFieldControl` (the custom-field form control) | `apps/web/src/components/shared/custom-fields-section.tsx` |
| Audit | `AuditService.log` (tenant audit log) | `modules/audit` |

Nothing in this feature writes to config drafts, published config versions,
stock ledgers or accounting ledgers.

## 2. Minimal implementation plan

1. **Manifest schema + allowlists** (`modules/extensions/manifest/`): zod schema
   (strict objects everywhere), capability/action/screen/icon allowlists, the
   system permission catalog (`common/auth/permission-catalog.ts`).
2. **Validator** (pure): structure → executable-content scan → references →
   collisions (inside the manifest and against the tenant's registry) →
   permissions → modules → compatibility → upgrade safety. Returns every
   problem at once as `{ code, path, message }`.
3. **Persistence** (one migration, five tables, all with forced RLS):
   `tenant_extensions`, `extension_manifest_versions`,
   `extension_registry_entries`, `extension_records`, `extension_audit_events`.
4. **Lifecycle service**: validate (preview), install, enable, disable,
   upgrade, rollback to a stored version, uninstall preview, uninstall. Each
   mutation runs in one transaction behind a per-tenant advisory lock.
5. **Runtime service**: menus into `/me/config`, screen definitions, record
   CRUD and workflow transitions, all permission-checked per request.
6. **Web**: Settings → Customization → Extensions (list, details, validate,
   install confirmation, enable/disable, versions/compatibility, audit) and a
   generic `/extensions/:extensionId/:screenKey` screen renderer.
7. **Tests**: validator unit tests, permission evaluation tests, and an e2e
   suite against Postgres for lifecycle, isolation, RLS, ledgers and config.

## 3. Manifest specification (schema version 1)

```jsonc
{
  "manifestSchemaVersion": 1,
  "id": "pharma-cold-chain",              // ^[a-z][a-z0-9-]{2,39}$, unique per tenant
  "name": "Pharma Cold Chain",
  "description": "…",
  "version": "1.0.0",                     // semver MAJOR.MINOR.PATCH
  "publisher": { "name": "SoftDigit Solutions", "contact": "support@example.com" },
  "compatibility": {
    "minAppVersion": "1.0.0",             // compared with APP_VERSION when it is set
    "configSchemaVersions": [1],          // config snapshot schemas the extension understands
    "moduleRegistryVersion": 1            // MODULE_REGISTRY_VERSION it was written against
  },
  "requiredModules": ["storage-locations", "goods-receipts"],
  "capabilities": ["entities", "fields", "screens", "menus", "permissions", "actions", "workflows"],
  "permissions": [ { "key": "cold_chain.read", "label": "…", "grantedBy": ["goods_receipt:read"] } ],
  "entities":    [ { "key": "temperature_log", "label": "…", "pluralLabel": "…", "titleField": "…",
                     "readPermission": "cold_chain.read", "writePermission": "cold_chain.write",
                     "workflow": "temperature_review", "fields": [ /* custom-field vocabulary */ ] } ],
  "screens":     [ { "key": "temperature-logs", "type": "list", "entity": "temperature_log", "title": "…",
                     "columns": ["…"], "actions": [ { "key": "new", "label": "…", "action": "screen.open", "target": "…" } ] } ],
  "menus":       [ { "key": "cold-chain", "label": "…", "section": "operations", "icon": "storageLocations",
                     "screen": "temperature-logs" } ],
  "workflows":   [ { "key": "temperature_review", "entity": "temperature_log", "initialState": "RECORDED",
                     "states": [ { "key": "RECORDED", "label": "…" } ],
                     "transitions": [ { "key": "review", "label": "…", "from": ["RECORDED"], "to": "REVIEWED",
                                        "permission": "cold_chain.review" } ] } ]
}
```

The complete example is
`apps/api/src/modules/extensions/examples/pharma-cold-chain.extension.json`.

### Allowlists

| Declaration | Allowed |
|---|---|
| Capabilities | `entities`, `fields`, `screens`, `menus`, `permissions`, `actions`, `workflows` — each section used must be declared, and each declared one must be supported |
| Field types | the custom-field vocabulary: `text`, `number`, `date`, `boolean`, `select`, `multiselect`, with the same option/validation/default rules |
| Screen types | `list` (columns), `form` (fields), `detail` (fields) |
| Actions | `record.create`, `record.update`, `record.delete`, `record.transition`, `screen.open` |
| Menu sections / icons | the sidebar sections and the icons the module registry already uses |
| Permissions | `grantedBy` lists existing system permissions; `*`, `user:manage`, `billing:manage`, `api:manage`, `audit_log:read` are refused |
| Workflows | finite states, an initial state, transitions `from → to` with an optional permission. No conditions, scripts, timers, webhooks or side effects |

Anything else is rejected: unknown keys anywhere (`UNKNOWN_PROPERTY`), keys that
suggest code (`script`, `code`, `handler`, `sql`, `expression`, `import`, … →
`EXECUTABLE_CONTENT`), and text that embeds markup or `javascript:` URLs.

### Error codes

`INVALID_JSON`, `INVALID_STRUCTURE`, `UNKNOWN_PROPERTY`, `EXECUTABLE_CONTENT`,
`UNSUPPORTED_SCHEMA_VERSION`, `UNSUPPORTED_CAPABILITY`, `UNDECLARED_CAPABILITY`,
`DUPLICATE_IDENTIFIER`, `RESERVED_IDENTIFIER`, `UNKNOWN_REFERENCE`,
`ENTITY_COLLISION`, `FIELD_COLLISION`, `SCREEN_COLLISION`, `MENU_COLLISION`,
`PERMISSION_COLLISION`, `WORKFLOW_COLLISION`, `INVALID_PERMISSION`,
`PRIVILEGED_PERMISSION`, `UNSUPPORTED_ACTION`, `UNSUPPORTED_WORKFLOW`,
`INVALID_FIELD`, `UNKNOWN_MODULE`, `MODULE_DISABLED`,
`CONFIG_SCHEMA_INCOMPATIBLE`, `APP_VERSION_INCOMPATIBLE`,
`REGISTRY_VERSION_INCOMPATIBLE`, `ALREADY_INSTALLED`, `EXTENSION_MISMATCH`,
`VERSION_NOT_NEWER`, `VERSION_CONTENT_MISMATCH`, `UNSAFE_UPGRADE`.

## 4. Lifecycle

```
(preview) DRAFT ─validate→ VALIDATED ─install→ INSTALLED ─enable→ ENABLED
                                                  ▲   │            │
                                                  │   └──uninstall │disable
                                             enable│               ▼
                                                   └────────── DISABLED ─uninstall→ UNINSTALLED
```

`DRAFT`/`VALIDATED` are the stateless preview (`POST /settings/extensions/validate`),
as config drafts are previewed before publish; persisted states start at `INSTALLED`.

| Operation | Rules |
|---|---|
| Install | Re-validates inside the transaction; refuses an extension already installed; reserves every identifier in `extension_registry_entries` (unique per tenant, so concurrent installs cannot both win) |
| Enable | Re-checks required modules (published config + plan) and compatibility with the running release |
| Disable | Hides menus, screens and record access; data is kept |
| Upgrade | Same id, strictly newer version; full validation; upgrade safety (no removing entities, fields, states or field types that stored records use); swaps registry entries and the active version in one transaction; any failure leaves the previous version active |
| Rollback | Re-activates a stored version through the same checks as an upgrade |
| Uninstall | Only when not enabled and no records remain (preview lists blockers); frees identifiers, keeps version history and audit |

## 5. Runtime integration and security boundaries

- **Tenant context**: every route runs under `TenantRlsInterceptor`; services read
  `companyId` from `TenantContext`, never from input; all five tables have
  forced RLS with the standard fail-closed `company_id` policy.
- **Permissions**: an extension permission is held only when the user already
  holds *every* system permission in its `grantedBy`. The manifest can narrow
  access, never widen it. Lifecycle routes require OWNER/ADMIN.
- **Entities**: records live in one tenant-scoped table as JSON validated by
  the custom-field value validator. No tables, columns or SQL are created.
- **Actions**: only the five catalogued actions; each maps to a method on
  `ExtensionRuntimeService`. Nothing touches stock, ledgers or documents.
- **Menus**: added by `MeConfigService` to the sidebar it already builds, only
  for users holding the menu's permission, and only while the extension is
  enabled and its required modules are usable. The web app shows them in the
  classic sidebar section the manifest names and, in the simplified navigation,
  as an "Extensions" group on the More tools page.
- **Workflows**: transitions are executed by `ExtensionRuntimeService` on
  extension records only (state + optimistic version check).
- **Config**: extensions never write `tenant_module_configs`, `config_versions`
  or custom field definitions; disabling a required module through a published
  config makes the extension unavailable at runtime.

## 6. Future executable extensions (boundary only — not implemented)

If custom logic is ever needed it must not run in the API or web process. The
boundary is the `ExecutableExtensionGateway` interface in
`modules/extensions/executable-extension.boundary.ts`; manifests that declare
code are rejected today (`EXECUTABLE_CONTENT`). A future implementation must:

- run code in an isolated worker or service (separate process/container, no
  database credentials, no network except the gateway);
- receive only explicit, manifest-declared capability grants, each checked
  against the caller's permissions at invocation time;
- authenticate every call (short-lived, signed, audience-bound token issued by
  the API for one tenant and one invocation);
- propagate tenant context in that token, never in the payload;
- enforce CPU, memory and payload limits and a hard execution timeout;
- write an `extension_audit_events` row per invocation (input hash, outcome,
  duration, actor);
- act on data only by calling the API's existing authorized endpoints, so RLS,
  guards and ledger services stay in the path.
