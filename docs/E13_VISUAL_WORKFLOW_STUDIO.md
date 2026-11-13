# E13 — Visual Workflow Studio, Simulation and Execution Debugger

## Implemented

- Added tenant-scoped workflow catalog endpoint: `GET /api/v1/workflow-engine/workflow-catalog`. It exposes only registered action, condition and trigger contracts, including executable/deferred status and parameter schemas.
- Added draft validation endpoint: `POST /api/v1/workflow-engine/workflows/:key/validate`. It runs the existing compiler, trigger/plugin validation, approval gate checks and tenant connection checks without persisting anything.
- Added immutable version metadata and historical retrieval: `GET /workflows/:key/versions` and `GET /workflows/:key/versions/:version`.
- Added company-specific cloning from an immutable source version: `POST /workflows/:key/clone` with `{ version, newKey? }`; the clone is published through the same compiler and security checks.
- Added a PII-safe execution debugger endpoint: `GET /api/v1/workflow-engine/debug/:entityType/:entityId`. It is tenant-scoped and redacts credential/identity keys from timeline details while retaining node, outcome, channel and timestamp information.
- Updated the visual workflow page with registered-node contracts, immutable version history, draft validation before publish, and execution tracing.

## Validation

- Workflow registry/compiler tests: **23 passed**.
- API and web TypeScript checks: **passed** (`tsc --noEmit`).
- API and frontend health endpoints remained HTTP 200 during development.
- Production build commands remain environment-blocked in this checkout: Nest CLI dependency resolution fails before compilation and the web workspace has no `vite` executable. No source-level TypeScript errors were reported.

## Acceptance mapping

- Compiler rejection before save/publish: implemented by `validate` and the canvas publish gate.
- Tenant-safe, PII-redacted node tracing: implemented by `debugForEntity` and authenticated company scoping.
- Immutable enabled versions: existing `WorkflowRegistryService.publish` writes append-only `WorkflowVersion` rows and runtime threads pin a version; edits publish a new version.

The existing runtime remains authoritative; this work adds the admin surface and does not replace execution.
