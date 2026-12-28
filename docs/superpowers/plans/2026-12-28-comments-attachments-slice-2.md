# Comments with attachments, slice 2: the other stock, return and sales documents

> Executed inline (superpowers:executing-plans): TDD per task, one independent review at the end.

**Goal:** the slice 1 comments panel on seven more website documents.

**Spec:** `docs/superpowers/specs/2026-12-28-comments-attachments-design.md` (slice 2). Slice 1 plan beside this one.

**Branch:** `feat/record-comments-slice-2`, on top of `feat/record-comments` (PR 1080). Local commits only; nothing is pushed without the user's yes.

## Scope

| Path under `/api/v1` | Type | Permission | Module | Store rule | Website |
| --- | --- | --- | --- | --- | --- |
| `goods-issues` | `GOODS_ISSUE` | `goods_issue:read` | `goods-issues` | the issue's store | create form, detail dialog |
| `returns/supplier` | `SUPPLIER_RETURN` | `shop:read` | `returns` | the return's store | create form, detail dialog |
| `stock-transfers` | `STOCK_TRANSFER` | `stock_transfer:read` | `stock-transfers` | sending **or** receiving store | create form, new view dialog |
| `stocktakes` | `STOCKTAKE` | `shop:read` | `warehouse` | the count's store | create form, detail page |
| `sales-quotations` | `SALES_QUOTATION` | `shop:read` | `sales-quotations` | store, and the plan includes `sales_quotations` | create form, view dialog |
| `sales-orders` | `SALES_ORDER` | `shop:read` | `sales` | store, and the plan includes `sales_orders` | create form, order page |
| `delivery-notes` | `DELIVERY_NOTE` | `shop:read` | `dispatch` | the note's store | note detail (made from an order) |

**Not built:** customer returns, goods issue returns, damaged stock. They are in the design but have no website screen.

## Global constraints

- Every rule of slice 1 holds (who can add, files, deleting, clean-up, restore, never printed).
- One new migration after `20270730000000`; that one is pushed and is not edited.
- Entry CSS stays within 235 KB (233.7 KB today): the new dialog reuses existing classes.
- A new comment is sent immediately after its record is created, before any post, email or page change.

## Review focus

- A type the daily clean-up does not look up: its comments are removed after 30 days.
- A restore gives goods issues and sales orders new ids: comments must follow, also on a second restore.
- A person who cannot open a record (other store, plan without the feature) reaching its comments or files.
- A second click while comments upload creating a second record.
- A typed comment lost because a later step (post, send) failed.

## Task 1: Server — the seven kinds

`prisma/schema.prisma`, `prisma/migrations/20270731000000_record_comments_more_documents/` (`ALTER TYPE "CommentedRecordType" ADD VALUE`), `common/record-comments/record-kinds.ts`, `modules/record-comments/{record-access,record-comments.controller,record-comments.module}.ts`.

- `RecordAccess.require` handles every type explicitly; no "else is a goods receipt".
- Tests first: `record-access.spec` (each type: found, other store refused, transfer readable from either end, plan feature asked), `record-comments.controller.spec` (every kind guarded as its record), `custom-field-values.spec` controller list.

## Task 2: Server — clean-up and restore

- `cleanup.service.ts`: the "does the record still exist" lookup is a `Record<CommentedRecordType, …>`, tested for every enum value.
- `tenant-backup.service.ts`: goods issues and sales orders: note ids by store and number before the deletes, repoint after both are made again. Test: restore twice.

## Task 3: Server — over HTTP

`test/record-comments.e2e-spec.ts`: for each new kind a Viewer of the store posts a comment with a file and reads it back; a person of another store is refused; for a transfer the receiving store succeeds and a third store is refused.

## Task 4: Website — panels on saved records

`api/record-comments.ts` (kinds); `CommentsPanel` on the seven detail views, outside any edit or status condition. Stock transfers get a *View* dialog. One test per page.

## Task 5: Website — comments while creating, printed-note labels

`useCommentOnCreate` + `CommentOnCreate` on goods issue, supplier return, stock transfer, stock count, price quote (draft and send) and customer order forms. New records only. Every submit button also waits for `comment.sending`. Where Cancel already asks about unsaved work, a written comment counts. Rename to *Note on printed document*: supplier return "Remarks" and goods issue "Notes" (both print).

## Task 6: Whole check

Related API unit and end-to-end tests, all web tests, lint, type checks, build, bundle budget, schema drift; try the flows in the running app; independent review and one fix pass.
