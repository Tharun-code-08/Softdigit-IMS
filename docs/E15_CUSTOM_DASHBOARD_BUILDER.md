# E15 #193 — custom dashboard builder

Branch: `feature/e15-custom-dashboard-builder`, target `deploy`.

Implemented:

- Tenant dashboard configuration is stored in the existing tenant-scoped `company_settings` table under a reserved server-managed key. No schema migration is required.
- Draft, publish and rollback APIs live under `/api/v1/dashboard/layout`. Publishing creates an immutable numbered history entry; PostgreSQL advisory transaction locks serialize updates.
- The current dashboard remains the default when no tenant configuration exists. The existing API query and its bounded shop/tenant authorization continue to provide all data.
- A fixed widget catalog covers KPI cards, movement, categories, receipts, issues, top products, low-stock alerts and attention summaries.
- Each widget has a required permission and module. The resolved layout drops widgets when the caller lacks the permission or the module is disabled. A personal preference only reorders the already-authorized result and cannot introduce a new widget.
- The dashboard page consumes the resolved layout and conditionally renders the governed widget sections. The tenant-admin builder is available at `/settings/dashboard-builder`.
- Tenant configuration is cached for 30 seconds; the existing dashboard data queries remain bounded by their current limits and shop scope.

Validation:

- Dashboard layout lifecycle/security suite: 4 tests passed.
- API TypeScript check: passed.
- Web TypeScript check: passed.
- `git diff --check`: passed.
- Local API health: HTTP 200 at `http://localhost:3000/api/v1/health`.

Remaining before closing #193:

- Full browser verification and frontend production build.
- More widget-specific data contracts and saved report widgets beyond the existing dashboard payload.
- Cross-process cache invalidation and production metrics for layout cache hits/misses.
- CI validation and reviewer confirmation.
