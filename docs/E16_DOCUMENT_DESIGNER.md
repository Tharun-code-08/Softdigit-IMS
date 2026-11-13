# E16 #194 — document designer implementation evidence

Branch: `feature/e16-document-template-designer`; base: `deploy`.

## Implemented

- Tenant administrator UI at `/settings/document-templates`, linked from Settings.
- Invoice, purchase-order, goods-receipt and goods-issue presentation text, terms, header/footer and spacing.
- Company defaults and explicitly published branch overrides; branch ownership checked server-side.
- Draft, publish and rollback endpoints under `/api/v1/document-designs/:kind`.
- Immutable numbered versions with actor/time metadata, serialized using PostgreSQL transaction advisory locks.
- Selected template content pinned per document on first render. Existing pinned documents do not adopt subsequent publication or rollback. Default layout is also pinned.
- Authenticated PDF preview using an existing accessible document's source data and unsaved editor contents; request-local overrides neither publish nor write a template binding or branding snapshot.
- Three reviewed plain-text placeholders. Strict schema rejects unknown properties, arbitrary markup and template expressions; final output uses existing escaping renderers.
- Existing GST blocks and number-series identifiers remain outside the editable schema. Branding resolution and production PDF renderers are reused.
- Reserved company-setting namespace blocks alternate generic-setting writes. Storage reuses tenant-scoped company settings, requiring no new migration.

## Executed validation

- API focused regression: 3 suites, 22 tests passed (parser, lifecycle, historical binding, preview isolation, tenant/branch access and company-settings regressions).
- API TypeScript check passed after regenerating the current deploy Prisma client.
- Frontend designer tests: 1 file, 2 tests passed (save without implicit publication; authorization error state).
- Actual API health endpoint returned HTTP 200 on 2026-11-14.
- Focused API ESLint passed after replacing a control-character regex.
- Web production build attempted: blocked by missing locally installed `@tauri-apps/api/core` from the existing desktop integration. Dependency installation in progress; no passing build claimed.
- Web TypeScript initially found the same missing desktop dependency and two existing unused declarations in EnterpriseReportsPage; the declarations were corrected without changing report behavior.

## Not yet complete

- Barcode label designer and reviewed QR/barcode placement.
- Custom-field placement with published read-role enforcement.
- More flexible layout and branding controls beyond the existing branding resolver.
- Published-configuration entitlement gating for branch overrides.
- Actual database-backed concurrency/RLS tests for this new lifecycle (current service tests exercise a transaction stub).
- Browser and PDF visual verification; full builds and frontend checks must finish successfully.
- Freeze renderer implementation/asset revisions for reproduction across future code deployments. Current bindings freeze template content, not the renderer binary or changes to source transactions.

Issue #194 must remain open until these requirements and verification are complete. No production-readiness or full completion claim is made.
