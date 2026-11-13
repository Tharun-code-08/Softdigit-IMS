# E14 — Advanced Business Rules Studio

## Implemented

- Tenant policy CRUD now validates every condition against a fixed, module-specific vocabulary. Unknown facts, comparators, condition keys, enum values, action names and action values are rejected server-side.
- Added `purchaseOrder` facts (`amount`, `riskScore`, `supplierTier`, `category`) and approval actions (`requiresApproval`, `approvalCount`, `approvalRole`) to the shared vocabulary.
- Added authenticated tenant endpoints:
  - `GET /api/v1/workflow-engine/policy-vocabulary`
  - `GET /api/v1/workflow-engine/policies/conflicts`
  - `POST /api/v1/workflow-engine/policies/simulate`
- Conflict detection reports same-priority rules with identical conditions and different actions. Simulation returns matched rule IDs, merged action and the precedence explanation (lower numeric priority is applied last and wins on overlapping fields).
- Replaced the policy JSON textareas in the web workflow page with a vocabulary-driven visual condition/action builder and simulation panel.
- Depth, branch and `in`-value limits remain enforced to bound evaluation cost.

## Validation

- Policy service and vocabulary tests: **11 passed**.
- Web and API TypeScript checks: **passed** (`tsc --noEmit`).
- API production build could not execute in this checkout because the installed Nest CLI dependency graph fails before compilation (`brace-expansion` imports a missing `balanced-match` export); no source compilation error was reported.
- Web production build could not execute because the checkout is missing the `vite` executable.
- Existing API and web watchers remain the local runtime source of truth; no duplicate watcher was started.

## Security and limitations

All policy reads and writes use the authenticated user's `companyId` and owner/admin guards. The policy engine is deterministic and does not execute scripts or free-form expressions. Existing notification policies provide timestamps but do not yet have a separate immutable policy-version table, and purchase-order confirmation is not yet wired to create multi-approval requests from `requiresApproval`; these are follow-up items before calling the complete approval workflow production-ready.
