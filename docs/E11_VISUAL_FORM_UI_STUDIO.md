# E11 — Visual Form and UI Studio

## Implemented

- Added tenant-scoped Prisma contracts and migration for `FormDefinition`, immutable `FormVersion`, `FormSection`, `FormField` and `FormRule`.
- Added RLS policies for every form table; all API queries are also scoped by the authenticated company.
- Added `FormStudioService` and authenticated admin endpoints:
  - `GET /api/v1/forms`
  - `GET /api/v1/forms/:moduleKey/:formKey`
  - `POST /api/v1/forms/validate`
  - `POST /api/v1/forms`
  - `POST /api/v1/forms/:moduleKey/:formKey/rollback`
- Validation is server-authoritative: only modules that support custom fields are accepted, fields must be core/custom fields belonging to the module, core mandatory fields cannot be omitted, duplicate/invalid keys are rejected, widths are bounded, and conditions are restricted to the existing registered safe condition vocabulary.
- Recursive executable keys (`script`, `expression`, JavaScript/event handlers, HTML/markup) are rejected. The API never evaluates customer-supplied code.
- Publish always appends a new immutable version. Rollback reads a historical schema and publishes a new version rather than mutating history.
- Added `/settings/form-studio` with section/field ordering, width/required/read-only controls, validation, publish/rollback controls and a runtime layout preview. The API contract is JSON and can be consumed by mobile clients.

## Validation evidence

- Prisma schema validation: passed.
- Form studio service tests: 2 passed (unknown fields/executable conditions rejected; safe mandatory layout accepted).
- API and web TypeScript checks: passed.
- Local API and frontend health: HTTP 200.
- Production builds remain environment-blocked by the checkout's missing/broken CLI dependency graph; no TypeScript source errors were reported.
