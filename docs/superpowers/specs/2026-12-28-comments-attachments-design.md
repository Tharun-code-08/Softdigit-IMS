# Comments with attachments

Date: 2026-12-28. Status: approved by the user on 2026-12-28. Nothing is built.
Based on `deploy` at `fa615310f`.

## Why

People doing a material request (PR), purchase order, goods receipt (GR) or a product want to keep the proof with the
record: a supplier quote, a delivery challan, photos of damaged goods, and the discussion about them. Today there is
only a remarks box, which takes text and prints on documents.

The "why" is our reading of the request, not the user's own words.

## Decided by the user

- "Remarks" becomes comments, and people can attach photos or other files.
- Comments and files are internal. A small printed-note box stays for text meant for suppliers and customers.
- Anyone who can open a record can add comments and files to it, including Viewers, Employees, Sales and
  Accountants.

## What people see

**While creating** a material request, purchase order, goods receipt or product: a *Comments* box with an *Attach*
button, below the form. On a phone browser, Attach can open the camera.

**On a saved record:** a *Comments* list, oldest first: who, when, the text, the files. A box at the end adds more.
It stays usable after the record is posted, confirmed or cancelled.

**Printed note:** where a *Remarks* box exists today and its text prints, it is renamed *Note on printed document*
and works as before. Exports keep the column name "Remarks" so existing sheets still match.

**Material requests:** get comments as well. The *Notes* box stays for now, because the phone app shows notes and
will not show comments until slice 3. The approval page of a request shows the request's comments and files, so the
approver sees the proof; comments approvers already write in Approvals are listed on the request too.

**Products** have no remarks box today, so this is a new section. The product picture stays as it is.

## Rules

| Topic | Rule |
| --- | --- |
| Who can read and add | Anyone who can open the record; store limits apply as on the record. The person a material request is assigned to for approval can also read and add, even from another store. |
| Approvers' older comments | Shown on the request only to people who can already see them in Approvals, across all its approval rounds. |
| Editing | No editing after posting a comment. |
| Deleting | Your own; a workspace owner or admin can delete any. A "Deleted by ..." line stays. The file itself is removed 30 days later. |
| Content of a comment | Text (up to 2,000 characters), files, or both. |
| Files | Up to 15 MB each, 10 per comment. |
| Types | Photos, PDF, Excel, Word, text, zip, video and most others. Programs, scripts, HTML and SVG are refused. |
| Viewing | Photos and PDFs preview on screen. Everything else downloads. |
| Printing and sharing | Comments and files never appear on PDFs, emails, WhatsApp documents or supplier and customer pages. |
| Plan ended | Reading works; adding does not. |
| Copying a record | Comments do not carry over, including from a purchase order to its goods receipt. |
| Deleting a record (a draft goods receipt or a product) | Its comments and files go with it, after the same 30-day wait. |
| Restoring a workspace backup | Comments follow their purchase orders, goods receipts and products. A restore drops records made after the backup, so their comments go too, after 30 days. |

A 15 MB limit holds only a short video clip.

**Worth knowing:** an Employee can open products and material requests, so a supplier quote attached there is
visible to them.

## Not included

- The phone app (slice 3, with its own brief first).
- Accounting screens: customer bills, credit notes, payments, supplier bills.
- Mentions, notifications, reactions, editing, file versions.
- Sending an attachment to a supplier or customer.
- Reading attachments with the AI.
- Converting old remarks into comments.

**It would be a failure if** a supplier or customer could see a comment or file, if someone could open a file of
another workspace or a store they have no access to, or if a file someone attached were silently lost.

## Approaches

| Approach | Trade-off |
| --- | --- |
| **A. One shared comments-and-files store used by every record (picked)** | Built once; each new screen is a small addition. Needs its own permission check per record type. |
| B. A comment table and a file table per document type | Simple checks, but the same code four times now and again in slice 2. |
| C. Only a file upload next to the existing remarks box | Least work. No discussion history, no who-and-when, and remarks still print. |

## How it is built

### Data
- `record_comments`: company, record type, record id, store (empty for products), author, text, a key made by the
  page (so a double send is kept once), created, deleted at and by.
- `record_attachments`: company, comment, file name, type, size, storage key, state (pending, ready), key, created,
  deleted at.
- Both carry `company_id` with row-level security, and are listed as `shared` in `table-ownership.ts`.
- `remarks` and `notes` columns are not renamed, migrated or dropped. Purchase order remarks hold hidden document
  data, sales order remarks are parsed for terms, and workspace settings can require or hide the field.

### Server
- New module `record-comments`. One place lists, for each record type: the read permission
  (`purchase_order:read`, `goods_receipt:read`, `product:read`, `shop:read` for material requests) and how to find
  the record's company and store. Every call goes through it, including downloads.
- Adding needs that same read permission, so view-only roles can post and upload. The guards for an ended plan and
  for suspended workspaces still apply.
- Calls: list; add a comment with the names of the files to come; upload each of those files (author only); open a
  file; delete a comment or a file.
- One file per upload request. Scripts and programs are refused by a list of blocked endings and by the first bytes
  of known program formats. Bytes alone cannot tell a script from a text file, so nothing is served in a way that
  runs: only photos and PDFs confirmed by their bytes preview, and the rest download.
- Only the person assigned to approve a material request gets access beyond the record's own rules.
- The virus scanner that HR documents use runs on each file. It lets files through when it is not running.
- Downloads stream through the API after the check, as attachments with `nosniff`. No public or `/uploads` links.
- Storage keys start `tenant-<companyId>/`, and writes go through the existing storage accounting, so files count
  toward the workspace's storage.

### Saving from the create form
The page keeps the chosen files, saves the record, then adds the comment with all the file names and uploads the
files one by one with progress. Today the create pages move away as soon as the record is saved; they wait for the
uploads instead. A file that fails shows *Try again* while the page still holds it. After a reload it shows *Not
uploaded, choose the file again*, until the author uploads or removes it. Leaving the page during upload asks first.

The other way (upload first, link on save) survives a closed tab better, but changes all four save calls and needs
clean-up of files that were never linked. We pick the simpler one.

### Material request notes
The web and phone *Notes* stay as they are until the phone app has comments; whether to retire them is decided with
slice 3. Saving a request today clears the notes when a caller sends none, so any caller that stops sending them
needs the server changed first.

### Backup restore
Restore deletes purchase orders and goods receipts and creates them again with new ids
(`tenant-backup.service.ts`). It must move their comments to the new ids, matching by the backup's ids and by store and
document number, so that restoring twice keeps them.

### Trying an upload again
Each attempt writes under a new storage key: the storage accounting refuses a key whose earlier write did not finish,
and only local disk tidies up after a failed write.

### Clean-up
A daily job removes abandoned upload attempts (a failed one is also removed at once), and files of comments deleted 30 days ago. A comment whose record no longer exists is first marked,
and removed only 30 days later.

### File storage
- A private S3 bucket for attachments, chosen by its own setting (for example `ATTACHMENTS_STORAGE=local|s3`).
  The existing `STORAGE_TYPE` switch moves every stored file at once and would strand the ones on disk.
- The attachments storage has its own accounting kind and is added to storage reconciliation, which today looks at
  the one configured backend only.
- Local disk on a developer's machine.
- The existing S3 code insists on access keys. It must be able to use the server's own AWS role.
- Why not the server disk: it is 30 GB, and the files backup runs four times a day and is kept 35 days (notes of
  5 December, not re-checked). Attachments would fill it and be copied many times.
- The bucket has versioning, with old versions removed after 35 days. Attachments are not inside the server's files
  backup or a workspace's own backup download.

## Slices

1. **Website: material requests, purchase orders, goods receipts, products.** Shared store, server module, the
   Comments panel, printed-note rename, approval page.
2. **Website: goods issues and their returns, supplier returns, customer returns, damaged stock, stock transfers,
   stocktakes, price quotes, customer orders, delivery notes.** The same panel on each.
3. **Phone app.** A brief for approval first.

Until slice 3, comments and files added on the website do not appear in the phone app.

Left out unless asked for: price requests to suppliers, supplier quotes and supplier agreements (they have their own
*Notes*), e-way bills, line notes, Accounting and HR.

## Before release

Each of these is unchecked, and the production ones need the user's yes:

- Upload size limit of the web server in front of the API (needs at least 16 MB).
- Where uploaded files are stored on production today.
- Whether the virus scanner is installed there.
- Create the bucket, give the server role access to it, set the setting.
- Whether any plan sets a storage limit (none was found in billing code).
- What removes a deleted workspace's files.

## Calls made without asking (please check)

Everything in *Rules* (except that anyone who can open a record can add) and *Not included*, the material request
*Notes* box staying until the phone app has comments, the approver from another store being able to read and add, the
30-day wait, and uploading after the record is saved.
