# Issue 184 — Admin workflow and policy UI

Implemented in `apps/admin`:

- Approval-chain editor builds a two-to-four level graph using the server action catalog and submits it to the compiler-backed workflow API.
- Policy rule editor loads the server policy vocabulary, creates only known scope/fact/comparator/action combinations, and supports drag-and-drop priority ordering.
- Feature-flag page lists tenant-resolved flags and writes audited overrides through the platform API.
- Added tenant routes: `approval-chain`, `policies`, and `features`.

Validation: admin TypeScript/build and tests are run as part of delivery. The UI intentionally disables approval-chain submission when the API does not expose the `approval` action, and policy controls are vocabulary-driven so unsupported expressions cannot be authored.
