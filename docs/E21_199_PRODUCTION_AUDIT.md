# E21 #199 — production audit and safety remediation

## Verdict

**PARTIALLY COMPLETE; NOT production-ready.** This PR must not close #199.
It addresses verified unsafe behavior, rather than claiming the entire attached
enterprise lifecycle specification is implemented. No active tenant data was
deleted, no restore was executed, and no recovery metrics were invented.

## Architecture findings

- NestJS API, Prisma/PostgreSQL with request/job tenant contexts and RLS;
  React/Vite web settings UI; BullMQ/Redis backup worker.
- Existing models: BackupJob, BackupArtifact, RestoreJob,
  BackupProviderCredential, CompanySetting, AuditLog and global DataRetentionConfig.
- Existing providers: filesystem, Google Drive OAuth and email. Existing credential
  encryption is distinct from the new backup artifact encryption.
- Existing backup extraction covered a subset of ERP tables as gzip JSON. It did
  not include the whole schema, documents, configuration snapshots or workflows.
- Existing restore was a destructive tenant replace; it skipped unmapped records,
  omitted some fields and could consider a different-company backup applicable.
  It is not a proven recovery workflow and must not be exposed as one.
- Existing backup APIs perform admin/plan checks in BackupService. Support session
  access is now refused explicitly. Sensitive audit writes now use logRequired.
- The existing global DataRetentionConfig is not a tenant lifecycle/hold engine.
  This PR does not relabel it or generic event retention as E21 completion.

## Implemented remediation checklist

- [x] Add AES-256-GCM artifact encryption with randomized nonce, authenticated
  versioned key header and explicit keyring. No key material is embedded in archives.
- [x] Fail backup initiation when encryption configuration is unavailable.
- [x] Convert tenant-owned legacy uploads to encrypted artifacts before storage.
- [x] Centralize entity/column allowlists, strip nested credential keys and exclude
  unapproved root objects. Newly added database columns cannot silently enter exports.
- [x] Constrain product extraction explicitly by owning company.
- [x] Use repeatable-read extraction, cap every entity at 5000 records and fail
  visibly rather than emit truncated successful backups.
- [x] Validate schema/entity collection shapes and decompression/input sizes.
- [x] Check checksum, GCM authenticity and real filesystem containment before use.
- [x] Store new local artifacts with exclusive creation and owner-only file mode.
- [x] Refuse foreign-company uploads and legacy plaintext downloads.
- [x] Reject active/populated tenant restore targets before deletion; API refuses
  active replacement and dry-run never advertises it as applicable.
- [x] Recheck Google OAuth initiation authorization and stop exposing provider
  exception messages through the callback URL.
- [x] Fail Drive delivery when credentials disappear; no fake successful upload.
- [x] Add bounded queue retry/backoff, completed-job replay guard and audit outcomes.
- [x] Update existing settings UI text and file acceptance for encrypted artifacts.

## Evidence / acceptance matrix

All paths below are relative to the repository root. COMPLETE applies to the
specific tested primitive, not to unexecuted database/provider workflows.

| Requirement | Implementation file | Proving test | Actual result | Status / remaining issue |
| --- | --- | --- | --- | --- |
| Complete and selected tenant export | backup/tenant-backup.service.ts | backup.service.spec.ts | Codec/dry-run tests pass | PARTIAL: subset only; no selected/date/document/config export workflow |
| CSV, JSON, ZIP and original files | backup.constants.ts, tenant-backup.service.ts | Real encrypted gzip/JSON round-trip | Passed for current JSON payload | PARTIAL: CSV/ZIP/documents not implemented |
| Manifest, counts, relationships/checksums | backup.service.ts sha256 | backup-security.spec.ts corruption test | Actual corrupted temp file rejected | PARTIAL: artifact checksum only; no package manifest or complete relationship inventory |
| Central secret exclusion | backup/export-policy.ts | backup-security.spec.ts allowlist/root/nested tests | Passed | COMPLETE for tested allowlisted entities; not proof of full-schema export |
| Cross-tenant access | backup.service.ts, tenant-backup.service.ts | Foreign artifact/source tests | Passed with database test doubles | PARTIAL: database/RLS/API integration not executed |
| Encryption at rest | backup/backup-crypto.ts | Nonce, key rotation, corruption/wrong-key tests | Real crypto passed | COMPLETE for tested codec; live storage/provider workflow unverified |
| Backup job processing | backup.processor.ts | Source audit; existing tests | Code compiled | PARTIAL: worker crash/retry/provider integration not tested |
| Backup integrity | backup.service.ts verifyArtifact | Actual filesystem checksum test; GCM tests | Passed | PARTIAL: full DB/files restore integrity not executed |
| Isolated tenant restore | tenant-backup.service.ts, backup.service.ts | Active target pre-delete refusal test | Passed | NOT IMPLEMENTED as a complete recovery workflow; unsafe active replacement disabled |
| Actual recovery drills and RPO/RTO | No completed implementation | No recovery run | NOT RUN | BLOCKED validation / NOT IMPLEMENTED workflow; no metrics reported |
| Tenant retention policies/history/schedules | Existing global DataRetentionConfig is insufficient | None | Not run | NOT IMPLEMENTED |
| Legal holds and backend enforcement | No complete hold engine found | None | Not run | NOT IMPLEMENTED; do not expose business purge |
| Controlled deletion and tombstones | No complete E21 workflow found | None | No deletion executed | NOT IMPLEMENTED; no destructive endpoint added |
| Lifecycle audit trail | backup.service.ts, backup.processor.ts; AuditService.logRequired | Source/type/build validation | Compiles; selected access tests pass | PARTIAL: export/hold/deletion/drill events absent |
| Separate support diagnostic packages | Existing redaction utility only | common/utils/redact.spec.ts | Tests pass | NOT IMPLEMENTED as diagnostic preview/history/download workflow |
| Management UI | SettingsBackupTab.tsx | hooks/use-backups.test.ts; web build | 1 hook test passed; build passed | PARTIAL: export/retention/hold/deletion/recovery centers absent |
| Large exports / bounded memory | tenant-backup.service.ts | Source audit and compile | Per-entity query cap present | PARTIAL: streaming/chunked large export not implemented; 5000-row limit fails visibly |
| Migrations / database consistency | Existing schema reused | prisma validate; migrate status | Schema valid; migrate status failed with schema engine error at localhost:25432 | BLOCKED DB validation; no new migration required for these safety changes |

## Actual validation results

- Backup plus redaction tests: **4 suites / 27 tests passed**.
- API production build, API lint and full API TypeScript check passed before final
  small safety edits; affected checks are rerun before delivery.
- Web production build and lint passed. Actual existing backup hook test: **1 passed**.
- An initially requested nonexistent SettingsBackupTab.test.tsx test returned
  "No test files found" (not counted as a pass); corrected to the existing hook test.
- Prisma schema validation passed. `prisma migrate status` failed (schema engine
  error, configured PostgreSQL localhost:25432). This is not migration success.
- No real backup worker, Drive/email delivery, database restore, recovery drill,
  business deletion, or browser UI flow was executed. Native/mock unit tests are
  not substituted for those requirements.

## Artifact format and operational instructions

New files are `.imsbackup`, with a versioned header containing a non-secret key ID,
12-byte nonce, 16-byte GCM tag and encrypted gzip/JSON. Header bytes are authenticated
as additional data. SHA-256 in BackupArtifact covers the encrypted file.

Set server-only `BACKUP_ENCRYPTION_KEYS` to a JSON object mapping key IDs to base64
32-byte random keys, and `BACKUP_ENCRYPTION_ACTIVE_KEY` to the active ID. Generate
keys using `openssl rand -base64 32`; keep them in the deployment secret manager.
Retain older keys until all associated artifacts are expired or migrated. Missing
keys intentionally fail closed. Do not expose the keyring in downloads or support
diagnostics. Database/provider metadata never contains the keys.

Legacy plaintext backups must be re-uploaded by their owning tenant. New files are
encrypted; old on-disk plaintext files are not silently rewritten or deleted. An
operator must inventory and securely migrate existing artifacts before launch.

Existing endpoints: `/api/v1/backups/status`, `/artifacts`, `/jobs`, `/jobs/:id`,
`/artifacts/upload`, `/artifacts/:id/download`, `/restore/dry-run`, `/restore/apply`
(active replacement refused), and Google connection/callback endpoints.

Run `npm test --workspace api -- --runInBand src/modules/backup
src/common/utils/redact.spec.ts`, `npm run build --workspace api`,
`npm run lint --workspace api`, `npm run test --workspace web --
src/hooks/use-backups.test.ts`, `npm run build --workspace web`.

## Remaining implementation gates

Implement the complete export catalog/config/documents and manifest, durable
export lifecycle, streaming packaging, isolated schema-compatible restore with
relationship/count/document verification, recovery drills/objective metrics,
tenant retention and legal holds enforced in all deletion paths, approved deletion
and tombstones, diagnostic package lifecycle, complete UI and database-backed
security/recovery tests. Current retry guards are not a crash-recovery proof.
Do not mark #199 complete or production-ready from this PR.
