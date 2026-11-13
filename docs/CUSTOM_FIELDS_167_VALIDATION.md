# Custom field engine (#167, epic #152)

## Existing implementation verified by source audit

- CustomFieldDefinition model and tenant/module/key uniqueness; eight value tables
  have nullable JSONB columns with GIN jsonb_path_ops indexes.
- Platform-admin draft list/create/update/archive/restore routes; supported modules
  checked against the module registry. Publishing includes active definitions in
  the snapshot; draft edits do not change the resolver's published definitions.
- Field identity is immutable; changing type checks stored values first. Options
  must be archived rather than removed, and fields can be archived/restored.
- Required rollout supports new/edited records. Existing values remain stored.
- Production interceptor validates create/update requests against published
  definitions, rejecting unknown/invalid/unauthorized values with HTTP 422.
- JSON response redaction removes unreadable fields and custom fields embedded
  from other modules. Export/PDF generation was source-audited for custom-field
  references; binary export/PDF behavior was not exercised in this validation run.

## Gaps fixed

- Lifecycle existence checks now explicitly constrain every query to the target
  company, including shop-owned document headers, independently of database RLS.
- Definition/default validation now checks number bounds, text length/pattern
  and repeated multiselect options. Invalid defaults cannot enter new snapshots
  and silently bypass write validation.

## Validation

- Four focused suites: 84 tests passed, including real HTTP requests through the
  production interceptor with config/persistence test doubles. These are not
  database-backed end-to-end tests.
- Tests cover HTTP 422 for unknown keys, wrong type, bounds and write roles;
  restricted-field response redaction; type-change lock before persistence;
  explicit tenant predicates across all eight value tables; default constraints.
- Prisma schema validation passed. No schema change or new migration required.
- Entire common/config suite: 17 suites / 275 tests passed. API production build,
  API lint, full API TypeScript check and git diff --check passed.
- Database-backed `custom-fields.e2e-spec.ts` and `custom-field-values.e2e-spec.ts`
  remain to be rerun: Docker's Linux engine was unavailable in this environment.
- Do not interpret unit/HTTP fixtures as production database or PDF verification.
