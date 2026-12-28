# Comments with attachments, slice 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Internal comments with files on material requests, purchase orders, goods receipts and products, on the website.

**Architecture:** One pair of tables for comments and files, reached through routes nested under each record (`/purchase-orders/:recordId/comments`), so the existing permission, module, store and subscription guards apply. Files go to their own storage (local folder or private S3 bucket). The web saves the record first, then sends the comment and uploads the files one by one.

**Tech Stack:** NestJS 12, Prisma, PostgreSQL row-level security, BullMQ, `@aws-sdk/client-s3`, React, TanStack Query, Jest (API), Vitest (web).

**Spec:** `docs/superpowers/specs/2026-12-28-comments-attachments-design.md`

**Base:** `deploy` at `fa615310f`. Before starting, fetch and rebase on `origin/deploy`, and check the newest folder in `apps/api/prisma/migrations` sorts before this plan's migration.

## Global Constraints

- Up to 15 MB a file (`15 * 1024 * 1024`), 10 files a comment, 2,000 characters of text. A comment needs text, files, or both.
- Refused: programs, scripts, HTML, SVG. Preview only photos (JPEG, PNG, WebP) and PDF confirmed by their bytes; everything else downloads.
- Anyone who can open a record can read and add. The person a material request is assigned to for approval can too, from any store.
- API keys are refused on every comment route, reading included.
- No editing. Delete your own; `OWNER` and `ADMIN` delete any. Files leave storage 30 days after deletion.
- Comments and files never appear on PDFs, emails, WhatsApp documents, portals or exports.
- `remarks` and `notes` columns are not changed. The material request *Notes* box stays. Exports keep the column name "Remarks".
- Printed box label, exact: **Note on printed document**. Upload-failed text, exact: **Not uploaded, choose the file again**.
- New tables carry `company_id` with forced row-level security and are `shared` in `table-ownership.ts`.
- Storage keys start `tenant-<companyId>/attachments/`, a new key for every upload attempt.
- Nothing on production (bucket, server role, settings, upload limit) changes without the user's yes.

## Review Focus

1. **Extension tricks** (`invoice.pdf.exe`, `PHOTO.JPG`, a name with no extension, an HTML file renamed `.pdf`): refused or downloaded, never run. Task 2.
2. **Empty file** (0 bytes): refused with a message. Task 2.
3. **Tamil or other non-Latin file names:** download keeps the name. Task 5.
4. **The same comment sent twice** (double click, retry after a timeout): one comment. Task 4.
5. **Another company's or another store's record id:** not found or refused, and no file bytes leave. Tasks 4, 5.

## Files

| File | Holds |
| --- | --- |
| `apps/api/prisma/schema.prisma`, `migrations/20270730000000_record_comments/` | The two tables |
| `apps/api/src/common/record-comments/record-kinds.ts` | The four record kinds: permission and module of each |
| `apps/api/src/common/record-comments/file-rules.ts` | What a file is, whether it is allowed, its safe name |
| `apps/api/src/common/record-comments/repoint.ts` | Moving comments to new ids after a restore |
| `apps/api/src/common/storage/attachment-storage.ts` | Local folder or S3 for attachment bytes |
| `apps/api/src/modules/record-comments/` | `record-access`, `record-comments.service`, `.controller`, `.dto`, `.module`, `cleanup.service`, `cleanup.jobs` |
| `apps/web/src/api/record-comments.ts`, `hooks/use-record-comments.ts` | Calls and queries |
| `apps/web/src/lib/comment-outbox.ts` | Sending a draft; files kept for another try |
| `apps/web/src/components/comments/` | `CommentDraft`, `CommentsPanel` |

Tests: API unit specs sit beside their files; web tests likewise.

---

### Task 0: A worktree of its own

The planning worktree sits inside the main checkout and has no `node_modules`, so tools there would use the main checkout's packages, and `prisma generate` would overwrite the client that other unfinished work uses.

- [ ] **Step 1:** In the worktree that will be built in, run `npm ci`, and check that `node_modules/.prisma` now exists inside it before any `prisma generate`.
- [ ] **Step 2:** If the worktree is under `.claude`, Jest finds no tests. Unit: add `--testMatch "**/*.spec.ts"` to the commands below. End-to-end: make an untracked `apps/api/test/jest-e2e.local.json`, a copy of `jest-e2e.json` with `testMatch` replaced by `"testRegex": "\\.e2e-spec\\.ts$"`, and run `npx jest --config test/jest-e2e.local.json <name>` from `apps/api`. Never commit it.
- [ ] **Step 3:** "No tests found" is never the expected failing test: the run must name the new test and fail on it.

### Task 1: Tables

**Files:** Modify `apps/api/prisma/schema.prisma`, `apps/api/src/common/architecture/table-ownership.ts`. Create `apps/api/prisma/migrations/20270730000000_record_comments/migration.sql`, `apps/api/test/record-comments.e2e-spec.ts`.

**Produces:**

```prisma
enum CommentedRecordType { MATERIAL_REQUEST  PURCHASE_ORDER  GOODS_RECEIPT  PRODUCT }
enum RecordAttachmentState { PENDING  READY }

model RecordComment {
  id          String              @id @default(uuid()) @db.Uuid
  companyId   String              @map("company_id") @db.Uuid
  recordType  CommentedRecordType @map("record_type")
  recordId    String              @map("record_id") @db.Uuid
  authorId    String              @map("author_id") @db.Uuid
  body        String?             @db.VarChar(2000)
  /// Made by the page, so a double send is kept once.
  key         String              @db.Uuid
  createdAt   DateTime            @default(now()) @map("created_at") @db.Timestamptz(6)
  deletedAt   DateTime?           @map("deleted_at") @db.Timestamptz(6)
  deletedById String?             @map("deleted_by_id") @db.Uuid
  /// When the record was first found to be gone.
  orphanedAt  DateTime?           @map("orphaned_at") @db.Timestamptz(6)
  attachments RecordAttachment[]
  company     Company             @relation(fields: [companyId], references: [id], onDelete: Cascade)

  @@unique([companyId, key])
  @@index([companyId, recordType, recordId, createdAt])
  @@map("record_comments")
}

model RecordAttachment {
  id            String                @id @default(uuid()) @db.Uuid
  companyId     String                @map("company_id") @db.Uuid
  commentId     String                @map("comment_id") @db.Uuid
  key           String                @db.Uuid
  fileName      String                @map("file_name") @db.VarChar(200)
  contentType   String?               @map("content_type") @db.VarChar(100)
  sizeBytes     Int?                  @map("size_bytes")
  storageKey    String?               @map("storage_key")
  state         RecordAttachmentState @default(PENDING)
  createdAt     DateTime              @default(now()) @map("created_at") @db.Timestamptz(6)
  deletedAt     DateTime?             @map("deleted_at") @db.Timestamptz(6)
  deletedById   String?               @map("deleted_by_id") @db.Uuid
  fileRemovedAt DateTime?             @map("file_removed_at") @db.Timestamptz(6)
  comment       RecordComment         @relation(fields: [commentId], references: [id], onDelete: Cascade)
  company       Company               @relation(fields: [companyId], references: [id], onDelete: Cascade)

  @@unique([commentId, key])
  @@index([companyId, deletedAt])
  @@map("record_attachments")
}
```

- [ ] **Step 1: Failing test** in `record-comments.e2e-spec.ts`, following `test/tenant-isolation.e2e-spec.ts` for setup: a comment written as company A is not returned to company B, and inserting a row with company A's id while scoped to B is rejected.
- [ ] **Step 2:** `npm run test:e2e --workspace=api -- record-comments` fails: the tables do not exist.
- [ ] **Step 3:** Add the models (and the `Company` relations), generate the migration, then add to it the RLS block of `20270728600000_hr_notification_choices/migration.sql` for both tables (`ENABLE`, policy with the same `cond` for `USING` and `WITH CHECK`, `FORCE`). Add `'RecordComment', 'RecordAttachment'` to `TABLES.shared`, and `'modules/record-comments', 'common/record-comments'` to `FOLDERS.shared`.
- [ ] **Step 4:** The e2e spec passes; `rls-coverage.e2e-spec.ts` and `npm run test --workspace=api -- architecture` pass; `npx prisma migrate diff` shows no drift (the step `scripts/ci-local.sh` uses).
- [ ] **Step 5:** Commit `feat(comments): tables for record comments and files`.

### Task 2: File rules

**Files:** Create `common/record-comments/file-rules.ts`, `file-rules.spec.ts`, `record-kinds.ts`.

**Produces:**

```ts
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_FILES = 10;
export function safeFileName(name: string): string;   // base name, no control characters or quotes, at most 200, 'file' if empty
export function refusedName(name: string): boolean;
export function classifyFile(content: Buffer, name: string): { contentType: string; preview: 'image' | 'pdf' | null };
// throws BadRequestException { code: 'EMPTY_FILE' | 'FILE_TOO_LARGE' | 'FILE_TYPE_REFUSED' }

export const RECORD_KINDS = {
  'material-requests': { type: 'MATERIAL_REQUEST', permission: 'shop:read', module: 'purchase-orders' },
  'purchase-orders': { type: 'PURCHASE_ORDER', permission: 'purchase_order:read', module: 'purchase-orders' },
  'goods-receipts': { type: 'GOODS_RECEIPT', permission: 'goods_receipt:read', module: 'goods-receipts' },
  products: { type: 'PRODUCT', permission: 'product:read', module: 'products' },
} as const;
export type RecordKind = keyof typeof RECORD_KINDS;
```

Blocked endings, compared lower-case on the last extension: `exe msi bat cmd com scr ps1 vbs js mjs jse wsf sh jar apk app dmg deb rpm dll sys lnk reg hta msc cpl html htm xhtml svg php py rb pl`.
Blocked first bytes: `MZ`; `7F 45 4C 46`; `#!`; Mach-O `FE ED FA CE`, `FE ED FA CF`, `CE FA ED FE`, `CF FA ED FE`, `CA FE BA BE`.
Preview types by first bytes only (copy the checks in `modules/agent-platform/assistant/attachment-inspection.ts`, `sniff`); anything else is `application/octet-stream` with `preview: null`.

- [ ] **Step 1: Failing tests**

```ts
it.each(['invoice.pdf.exe', 'RUN.EXE', 'a.svg', 'page.html'])('refuses %s', (n) => expect(refusedName(n)).toBe(true));
it('refuses a program named like a photo', () => expect(() => classifyFile(Buffer.from('MZ....'), 'photo.jpg')).toThrow());
it('takes PHOTO.JPG with JPEG bytes as an image', ...)        // preview 'image'
it('takes HTML renamed to .pdf as a plain download', ...)     // octet-stream, preview null
it('takes a name with no extension', ...)                     // accepted
it('refuses an empty file', ...)                              // code 'EMPTY_FILE'
it('refuses 15 MB plus one byte', ...)                        // code 'FILE_TOO_LARGE'
it('keeps a Tamil name and strips a path', () => expect(safeFileName('a/b/ரசீது.pdf')).toBe('ரசீது.pdf'));
```

- [ ] **Step 2:** `npm run test --workspace=api -- file-rules` fails.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** The same command passes.
- [ ] **Step 5:** Commit `feat(comments): file type and name rules`.

### Task 3: Attachment storage

**Files:** Create `common/storage/attachment-storage.ts` and spec. Modify `common/storage/storage.module.ts`, `config/env.validation.ts`, `common/observability/storage-inventory.service.ts`, `apps/api/.env.example`.

**Produces:**

```ts
@Injectable() export class AttachmentStorage {
  kind(): `assets_${string}`;   // sha256 of 'attachments:local:<dir>' or 'attachments:s3:<region>:<bucket>'
  put(storageKey: string, content: Buffer, contentType: string): Promise<void>;
  read(storageKey: string): Promise<Buffer>;
  remove(storageKey: string): Promise<void>;   // a missing object is not an error
  list(cursor?: string, limit?: number): Promise<{ keys: string[]; nextCursor?: string }>;
  inspect(storageKey: string): Promise<{ bytes: number; checksum: string } | null>;   // sha256; null when missing
  configured(): boolean;   // false in production while ATTACHMENTS_STORAGE is unset
}
```

Settings: `ATTACHMENTS_STORAGE` (`local` default, or `s3`), `ATTACHMENTS_DIR` (`./storage/attachments`), `ATTACHMENTS_S3_BUCKET` (required for `s3`), `ATTACHMENTS_S3_REGION` (else `AWS_REGION`). The S3 client is built with the region only, so the server's AWS role is used. Do not reuse `S3Provider`: it requires access keys. The folder must not be inside `UPLOAD_STORAGE_DIR`. In production (`NODE_ENV=production`) with `ATTACHMENTS_STORAGE` unset, `configured()` is false: startup succeeds, text comments work, and uploads are refused (Task 5), so no file lands on the server disk by accident.

- [ ] **Step 1: Failing tests:** local mode writes, reads, lists and removes a `tenant-x/attachments/a/b` key in a temp folder; removing twice is fine; a key with `..` is refused; `kind()` differs between local and s3 settings; `inspect` gives size and sha256, and null when missing; `configured()` is false only in production with the setting unset; s3 mode sends Put/Get/Delete with the bucket (mock `S3Client.send`).
- [ ] **Step 2:** Run `npm run test --workspace=api -- attachment-storage`: fails.
- [ ] **Step 3:** Implement; provide and export from `StorageModule`; add the settings to env validation; in `StorageInventoryService.inventory()` also yield the attachment store's objects under `AttachmentStorage.kind()`, and in `scanBatch()` inspect those through `AttachmentStorage.inspect` (today every remote item is read through the main provider, the wrong place for these).
- [ ] **Step 4:** That command and `npm run test --workspace=api -- storage` pass.
- [ ] **Step 5:** Commit `feat(comments): own storage for attachments`.

### Task 4: Access, list, add, delete

**Files:** Create `modules/record-comments/{record-access,record-comments.service,record-comments.dto}.ts` and specs.

**Consumes:** Task 1 models, `RECORD_KINDS`, `MAX_FILES`, `safeFileName`, `refusedName`.

**Produces:**

```ts
export type FileDto = { id: string; key: string; name: string; size: number | null; state: 'PENDING' | 'READY'; preview: 'image' | 'pdf' | null };
export type CommentDto = {
  id: string; source: 'RECORD' | 'APPROVAL'; author: { id: string; name: string }; body: string | null; createdAt: string;
  deleted: { at: string; byName: string } | null; canDelete: boolean; files: FileDto[];
};
export class AddCommentDto { key: string /* uuid */; body?: string /* max 2000 */; files?: { key: string; name: string; size: number }[] /* max 10 */ }

class RecordAccess { require(user: RequestUser, type: CommentedRecordType, recordId: string): Promise<{ companyId: string }> }
class RecordCommentsService {
  list(user, type, recordId): Promise<CommentDto[]>;
  add(user, type, recordId, dto: AddCommentDto): Promise<CommentDto>;
  removeComment(user, type, recordId, commentId: string): Promise<CommentDto>;
  removeFile(user, type, recordId, commentId: string, fileId: string): Promise<CommentDto>;
}
```

`RecordAccess.require`: load the record inside the user's company (`MaterialRequest` and `Product` by `companyId`; purchase order and goods receipt through `shop.companyId`), else `NotFoundException`. Then `assertShopScope(user, shopId)` (products have no store). Exception: for a material request, the user who is `assignedTo` on the approval in `materialRequest.approvalId` skips the store check.

`list` for a material request also returns approval comments of every approval with `approvalType: 'MATERIAL_REQUEST'` and `referenceId: recordId`, filtered with `participantWhere(isShopScopedRole(user.role) ? user.id : undefined)`, as `source: 'APPROVAL'`, `canDelete: false`, merged by time.

- [ ] **Step 1: Failing tests** (mocked Prisma, as other module specs do):

```ts
it('answers not found for a record of another company', ...)
it('refuses a record of a store the person may not use', ...)
it('lets the assigned approver of a material request in from another store', ...)
it('keeps one comment when the same key is sent twice', ...)      // second call returns the first, no create
it('answers a conflict when the key belongs to another author or record', ...)
it('refuses a comment with no text and no files', ...)           // code 'EMPTY_COMMENT'
it('refuses 11 files and a blocked name', ...)
it('refuses an API key, for listing too', ...)                   // ForbiddenException
it('lets the author, OWNER and ADMIN delete, and nobody else', ...)
it('returns a deleted comment without text or files, naming who deleted it', ...)
it('removes a pending file at once and only marks a ready one', ...)
it('merges approval comments only for people who see them in Approvals', ...)
```

- [ ] **Step 2:** `npm run test --workspace=api -- record-comments` fails.
- [ ] **Step 3:** Implement. `add` looks the key up first, then creates the comment and its `PENDING` rows in one transaction; after a unique-key clash it reads again outside the failed transaction. An existing comment is returned only if author, record type and record id match, else `ConflictException`. A deleted comment also marks its attachments deleted.
- [ ] **Step 4:** Passes.
- [ ] **Step 5:** Commit `feat(comments): access, list, add and delete`.

### Task 5: Upload, open, routes

**Files:** Create `modules/record-comments/{record-comments.controller,record-comments.module}.ts`; extend the service and spec. Modify `app.module.ts`.

**Consumes:** `AttachmentStorage`, `classifyFile`, `MAX_FILE_BYTES`, `TenantStorageService.store/remove`, `ClamavScannerService.scan`, `oneFileUpload`.

**Produces:** `upload(user, type, recordId, commentId, fileId, file): Promise<FileDto>`; `open(...): Promise<{ name: string; contentType: string; content: Buffer }>`; `recordCommentsController(kind: RecordKind): Type<unknown>`, exported four times, each with `@Controller('<kind>/:recordId/comments')`, `@RequirePermission(permission)`, `@RequiresModule(module)` and these routes:

| Route | Does |
| --- | --- |
| `GET ''` | list |
| `POST ''` | add |
| `POST ':commentId/files/:fileId'` | upload, field `file` |
| `GET ':commentId/files/:fileId'` | open, via `@Res()` |
| `DELETE ':commentId'` | delete comment |
| `DELETE ':commentId/files/:fileId'` | delete file |

Upload order: access check, `storage.configured()` (else `ServiceUnavailableException` `{ code: 'ATTACHMENTS_NOT_SET_UP', message: 'Files cannot be attached yet. Your comment can still be sent.' }`), author check, state is `PENDING` (a `READY` one is returned as is), classify, scan, `storageKey = tenant-<companyId>/attachments/<fileId>/<randomUUID()>`, then `accounting.store(companyId, storage.kind(), storageKey, content, () => storage.put(...), () => storage.remove(storageKey))`, then mark `READY` with a conditional update (`where` still `PENDING` and `deletedAt` null). When it changes no row (removed, or uploaded twice at the same moment), remove the object just written through `accounting.remove`. Passing the clean-up callback removes a half-written object at once (spec, "Trying an upload again").

Open headers, as `hr-documents.controller.ts` sets them: `Content-Disposition: attachment; filename*=UTF-8''<encodeURIComponent(name)>`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.

- [ ] **Step 1: Failing tests:** only the author may upload; a blocked file leaves the row `PENDING` and writes nothing; a failed write leaves it `PENDING` and a second try uses a different key; `open` of another record's file id is not found; `open` of a `PENDING` or deleted file is not found; the header for `ரசீது.pdf` is percent-encoded UTF-8; a virus verdict refuses with `FILE_BLOCKED`; a file deleted while it was uploading leaves no object; of two uploads at once one object stays; with storage not configured nothing is written.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement; register the module (import `StorageModule`, provide `ClamavScannerService`).
- [ ] **Step 4:** `npm run test --workspace=api -- record-comments route-authorization public-routes` passes. Add to the e2e spec: add a comment, upload a PDF, download the same bytes, and get 403 posting as a user without `purchase_order:read`.
- [ ] **Step 5:** Commit `feat(comments): upload, download and routes`.

### Task 6: Clean-up and restore

**Files:** Create `modules/record-comments/{cleanup.service,cleanup.jobs}.ts`, `common/record-comments/repoint.ts`, specs. Modify `modules/backup/tenant-backup.service.ts` (after the goods-receipt loop that fills `grIdMap`, around line 560).

**Produces:** `RecordCommentCleanupService.run(now = new Date()): Promise<{ files: number; comments: number; failed: number }>`; `repointComments(tx: Prisma.TransactionClient, companyId: string, maps: Partial<Record<CommentedRecordType, Map<string, string>>>): Promise<void>`.

- [ ] **Step 1: Failing tests:** a file deleted 30 days ago is removed and `fileRemovedAt` set, one deleted 29 days ago is not; a comment whose record is gone gets `orphanedAt`, is removed with its files 30 days later, and is unmarked if the record exists again; a stored object of the attachments kind that is `ACTIVE`, over a day old and named by no attachment's `storageKey` is removed, while `WRITING` and `RECOVERY` rows and younger ones are left; `repointComments` moves a purchase order's comments to the new id and leaves unmapped ones; in `tenant-backup.service.spec.ts`, restoring the same backup twice keeps a purchase order's and a goods receipt's comments on the restored record.
- [ ] **Step 2:** `npm run test --workspace=api -- cleanup repoint tenant-backup` fails.
- [ ] **Step 3:** The unused-object sweep reads `tenantStorageObject` rows with `storageKind: storage.kind()` and removes them with `accounting.remove(companyId, kind, objectKey, () => storage.remove(objectKey))`; `remove` refuses unfinished rows, which storage reconciliation handles. Implement the job as `document-cleanup.jobs.ts` does (queue `record-comment-cleanup`, cron `10 4 * * *`, system access to find companies, then `TenantContext.run` per company). Restore gives orders and receipts new ids, so a backup's ids stop matching after one restore. Before the deletes in `applyTenantReplaceTx`, record the live ids by `<shopId>|<number>` for purchase orders (`poNumber`) and goods receipts (`grNumber`); both are unique per store and stores keep their ids. Build the maps given to `repointComments` with two entries per restored record, the backup's id and the recorded live id, each to the new id. Keep them apart from `poIdMap` and `grIdMap`. Products are matched by code and keep their ids, so `productIdMap` is enough for them.
- [ ] **Step 4:** Passes, and `npm run test --workspace=api` passes as a whole.
- [ ] **Step 5:** Commit `feat(comments): daily clean-up and restore`.

### Task 7: Web pieces

**Files:** Create `api/record-comments.ts`, `hooks/use-record-comments.ts`, `lib/comment-outbox.ts`, `components/comments/{CommentDraft,CommentsPanel}.tsx` and tests (all under `apps/web/src`).

**Consumes:** the Task 4 and 5 routes and DTOs.

**Produces:**

```ts
export type RecordKind = 'material-requests' | 'purchase-orders' | 'goods-receipts' | 'products';
export type CommentDraftValue = { key: string; body: string; files: { key: string; file: File }[] };
export const emptyDraft: () => CommentDraftValue;
export function postComment(kind: RecordKind, recordId: string, draft: CommentDraftValue): Promise<{ sent: boolean; failed: number }>;  // never throws
export function CommentDraft(props: { value: CommentDraftValue; onChange: (v: CommentDraftValue) => void; disabled?: boolean }): JSX.Element;
export function CommentsPanel(props: { kind: RecordKind; recordId: string; hideApproval?: boolean }): JSX.Element;
```

The upload call uses `FormData` with a 120,000 ms timeout. `comment-outbox.ts` keeps failed files by file id, and an unsent draft by `kind:recordId`, while the page is open; `CommentsPanel` offers *Try again* for the first and pre-fills the second. A pending file with nothing in the outbox shows **Not uploaded, choose the file again** to its author. While anything uploads, a `beforeunload` listener asks before leaving. Use `components/shared/file-picker.tsx` with `multiple`, `accept=""`. Previews: fetch the bytes, show a blob URL (image inline, PDF in a new tab), revoke it on close.

- [ ] **Step 1: Failing tests:** `postComment` sends the comment then each file in order; one failed upload gives `{ sent: true, failed: 1 }` and keeps that file; a failed comment call gives `{ sent: false }` and keeps the draft; an empty draft calls nothing. `CommentDraft` refuses a 16 MB file, an `.exe` and an 11th file with a message. `CommentsPanel` shows author, time, text and files, the deleted line, delete only when `canDelete`, hides `APPROVAL` rows when `hideApproval`, and shows the retry text.
- [ ] **Step 2:** `npm run test --workspace=web -- comment` fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Passes; `npm run typecheck --workspace=web` passes.
- [ ] **Step 5:** Commit `feat(comments): web comments panel and draft`.

### Task 8: Saved records and the printed note

**Files:** Modify `pages/GoodsReceiptPage.tsx` (detail dialog near line 1590, form label line 981), `pages/PurchaseOrdersPage.tsx` (label map line 140, form section line 1985, detail near line 2881), `pages/ProductsPage.tsx` (dialog `product-details`), `pages/MaterialRequestsPage.tsx` (after the notes line near 208), `pages/ApprovalsPage.tsx` (beside `ApprovalActivity`, line 351), `pages/GoodsReceiptPage.test.tsx` (lines 124, 191).

- [ ] **Step 1: Failing tests:** change the two goods receipt assertions to `Note on printed document`; add one test per page that opening a record renders the Comments panel for that kind and id; approvals: a `MATERIAL_REQUEST` shows the panel with `hideApproval`, a `PURCHASE_ORDER` approval shows none.
- [ ] **Step 2:** `npm run test --workspace=web -- GoodsReceiptPage PurchaseOrdersPage ProductsPage MaterialRequestsPage ApprovalsPage` fails.
- [ ] **Step 3:** Place `<CommentsPanel kind=... recordId=... />` in each spot (approvals: `recordId={active.referenceId}`), and rename the labels and `aria-label`s, keeping the required `*` on purchase orders. Export headers stay "Remarks".
- [ ] **Step 4:** Passes; search `apps/web/e2e` for `Remarks` and update purchase order or goods receipt steps only.
- [ ] **Step 5:** Commit `feat(comments): show comments on records, rename the printed note`.

### Task 9: Attach while creating

**Files:** Modify the create flows in the four pages: purchase orders (after `createMut.mutateAsync`, near line 1282, after any send), goods receipts (after `createGR.mutateAsync`, near line 730, before posting), products (after the product is created, near line 1300), material requests (the editor's `onSuccess`, near line 80, before `onDone`).

**Consumes:** `CommentDraft`, `emptyDraft`, `postComment`.

- [ ] **Step 1: Failing tests** for each page: saving with a draft calls `postComment` with the new record's id before the page moves on; saving with an empty draft does not call it; a `failed` or unsent result shows a warning and the record still counts as saved; editing an existing record shows no draft box. For goods receipts also: posting that fails and is retried sends the comment once.
- [ ] **Step 2:** Run the Task 8 test command: fails.
- [ ] **Step 3:** Add the draft box below each create form, await `postComment` with the button still busy, then clear the draft. Warning text: `Saved. Some files were not uploaded; open the record to try again.`
- [ ] **Step 4:** Passes; `npm run typecheck --workspace=web` and `npm run lint --workspace=web` pass.
- [ ] **Step 5:** Commit `feat(comments): attach files while creating`.

### Task 10: Whole check

- [ ] **Step 1:** `npm run ci:local` passes. On this PC, read `ci-local` traps first: from a `.claude` worktree it finds no API tests, and it can leave ports 3000 and 5200 busy.
- [ ] **Step 2:** Run the app locally and do, on the website: attach a photo and a PDF while creating a purchase order and a goods receipt; download both; post the receipt and add another comment; delete one; open the material request approval page as the approver.
- [ ] **Step 3:** Open the pull request into `deploy`, with the release list below in its description.

**Release list (not part of the build; each needs the user's yes):** web server upload limit at least 16 MB; private S3 bucket with versioning and 35-day expiry of old versions; server role access to it; `ATTACHMENTS_STORAGE=s3` and bucket settings before the release goes live; check the virus scanner; check plan storage limits; check what removes a deleted workspace's files.
