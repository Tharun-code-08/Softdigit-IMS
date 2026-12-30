# Table ownership: one database, one owner per table

The product is one PostgreSQL schema shared by all the apps (see [apps.md](apps.md)). The apps are kept apart in
the code, not in the database: every table has exactly one **owner**, and only the owner's code writes it. A test
reads the Prisma schema and the API source and fails when that stops being true. This note explains the rule, where
it is written down, and what to do when the test fails.

## The rule

1. Every Prisma model has one owner: `inventory`, `crm`, `accounting`, `compliance`, `reports`, `admin`, `platform` or
   `shared`.
2. Every folder under `apps/api/src/modules` and `apps/api/src/common` that writes a table belongs to one of the
   same seven.
3. A folder writes the tables of its own app and the `shared` tables. To change another app's data it calls that
   app's service, or publishes an event the owner handles.
4. The general ledger is read only inside `modules/accounting`. Other apps ask an accounting service for the figure.
5. Inventory code does not import Accounting or Compliance code (see "Imports between the apps" below).

Reading is otherwise not restricted: a report may read any table.

| Owner | What it holds |
|---|---|
| `inventory` | Products, stock, buying (suppliers, purchase orders, goods receipts, landed costs) and selling (customers, price lists, quotes, sales orders, deliveries, returns, POS profiles and shifts) |
| `crm` | Leads and the people behind them, what was done for them, permissions to contact, the CRM setup of a company (see [crm.md](crm.md)). Customers and quotations stay Inventory's: the CRM asks their services |
| `accounting` | Billing documents (customer bills, payments, credit notes, store closing, supplier bills and payments) and the books (accounts, vouchers, journals, periods, banking, currencies, budgets, assets) |
| `compliance` | GST masters (registrations, LUTs, HSN codes, tax categories, templates and rules), the GST portal, e-invoices, GSTR-2B and GSTR-3B, bills of entry, e-way bills, TDS |
| `reports` | Saved report filters. Reports read the other apps' tables and write none of them |
| `admin` | The workspace: company, stores, people and sign-in, subscription, settings and configuration, API access and integrations, email and WhatsApp, the assistant, backups and imports |
| `platform` | The operator's side: usage metering, incidents, operations alerts, support |
| `shared` | Written from every app by design: audit log, outbox events, document numbering, settings, approvals, notifications, workflows |

Two placements that are easy to get wrong: customers and suppliers belong to Inventory, and the bill a POS sale
saves belongs to Accounting (the POS profile and shift are Inventory's).

## Where it is written down

`apps/api/src/common/architecture/table-ownership.ts`:

| List | What it says |
|---|---|
| `TABLES` | Every model, under its owner |
| `FOLDERS` | The app of every folder that writes a table |
| `WRITES_ANY_TABLE` | Folders that load data for every app (`modules/backup`, `modules/data-import`) |
| `CROSS_OWNER_WRITES` | Writes into another app's table that exist today, each with its reason |
| `LEDGER_TABLES` | The general ledger's tables |
| `LEDGER_READS_OUTSIDE_ACCOUNTING` | Ledger reads outside `modules/accounting` that exist today, each with its reason |

The ownership is kept out of `schema.prisma` on purpose, so a branch that adds a table and a branch that changes
this list do not collide in the schema file.

## The test

`apps/api/src/common/architecture/table-ownership.spec.ts` runs with the API's unit tests
(`npm run test --workspace=api`). It reads `prisma/schema.prisma` and every `.ts` file under `apps/api/src` that is
not a spec, and finds:

- **writes** through the Prisma client: `.<model>.create`, `createMany`, `createManyAndReturn`, `update`,
  `updateMany`, `upsert`, `delete` and `deleteMany`, on any client (`this.prisma`, `tx`, `db`);
- **writes** in SQL text that names the table: `INSERT INTO`, `UPDATE … SET` and `DELETE FROM`;
- **ledger reads**: `findMany`, `findFirst`, `findUnique`, `aggregate`, `groupBy` and `count` on a ledger model, and
  `FROM` or `JOIN` followed by a ledger table.

A file's folder is `modules/<name>` or `common/<name>`.

What it cannot see: a model chosen at run time (`prisma[name].update(...)`), a client method passed around as a
value, SQL assembled from pieces, and anything a database trigger does. Review covers those.

## When the test fails

| Failing test | What happened | What to do |
|---|---|---|
| "gives every table exactly one owner", a model in the first list | A new table has no owner | Add the model under its owner in `TABLES` |
| The same test, a name in the second list | A model was renamed or dropped | Rename or remove it in `TABLES`, and in the two lists of exceptions if it is there |
| "gives every folder that writes a table one app" | A new folder writes tables, or a listed folder moved | Add the folder under its app in `FOLDERS`, or update its path |
| "lets a folder write only the tables of its own app", more found than listed | A folder now writes another app's table | Call the owner's service, or publish an event the owner handles |
| The same test, more listed than found | A listed write is gone | Delete its entry from `CROSS_OWNER_WRITES` and lower `CROSS_OWNER_WRITE_LIMIT` in the spec |
| "reads the general ledger only inside modules/accounting" | A new ledger read outside accounting | Ask an accounting service for the figure; delete the entry when a listed read goes |

## Imports between the apps

A folder owned by Inventory may not import a folder that `FOLDERS` gives to Accounting or Compliance, however it
is reached. `apps/api/src/common/architecture/import-direction.spec.ts` reads the imports of every Inventory file
(`../..`, `@/..`, `import()` and `export ... from`) and fails on any that lands in an Accounting or Compliance
folder. There is no allowed list any more: it was emptied when the counter sale and the returns moved behind the
billing port (below). `data-import` and `integrations/razorpay` also import accounting code today; the rule does not
look at them.

Inventory reaches the books through two ports in `common/ledger-port`, never through an import. Payroll has a third one
(below).

**Stock documents** use `LEDGER_PORT`. `common/ledger-port` holds the token and the `LedgerPort` interface: one method per thing that happened to stock (`onStockReceived`,
`onStockIssued`, `onStockTransferred`, `onStockCounted`, `onStockWrittenOff`, `onStockAdjusted`, `onCostOfSale`,
`onLandedCostPosted`, `onStockRevalued`, `onCustomerReturnReceived`, `onSupplierReturnShipped`). The caller passes the
facts it alone knows (the document, its number and date, what the stock ledger recorded) and never names an account.
Accounting implements the port in `modules/accounting/posting/stock-ledger.adapter.ts`; the mapping from a fact to
ledger lines is in `stock-voucher-lines.ts`, and `stock-voucher-lines.spec.ts` pins each voucher against what the stock
services used to post inline.

Three properties are the reason for the design, and a change to the port must keep them:

- The posting runs **inside the caller's database transaction**. A refused posting (a closed period, a frozen
  account) is thrown, never caught, so the stock document is rolled back with it. The books never lag and never drift.
- With the books not active the port does nothing, so a workspace without accounting behaves as before.
- The provider is global and imported by `AppModule` (`LedgerPortModule`), so an app without it fails at start-up.
  Do not give the port an optional or no-op fallback.

**The counter sale and returns** use `BILLING_PORT` and the `BillingPort` interface, because they *create*
accounting documents (invoice, receipts, credit note, e-invoice request) in their own transaction and need the saved
rows back for the till's response:

- `issuePosSale(tx, fact)` saves the paid invoice (with its own lines for a service), emits `invoice.created`,
  creates one receipt per payment, posts the invoice (`INVOICE/POST`) and each receipt (`PAYMENT_RECEIPT/POST`) while
  the books are active, and queues the e-invoice request, in that order. It returns the invoice and receipt rows as
  created.
- `issueCreditNoteForReturn(tx, fact)` finds the sale, refuses a foreign-currency or deferred invoice, saves the credit
  note on the sale's tax template and dimensions, posts it (`CREDIT_NOTE/POST`), queues its e-invoice request and
  settles the return's invoice with it.
- `applyCreditNoteToInvoice` (the apply-credit endpoint) and `applyDebitToSupplierBill` (the supplier return's
  debit note; the return's own row is still written by `modules/returns`) complete the writing side.
- `supplierReturnAmounts` prices a return to the supplier as the bill priced it, and `cashPaymentMethods`,
  `shopTakings` and `gstr1ForDay` are what a shift and the end-of-day report read back from the books.

The caller draws the document numbers (so the numbering order did not move) and passes them in. Accounting implements
the port in `modules/accounting/posting/billing.adapter.ts`, and `billing.adapter.spec.ts` pins the rows, the voucher
identities and the order of the writes against what the till and the returns used to do inline. The same three
properties hold: in the caller's transaction, thrown and never caught, a global provider that fails start-up when
missing.

**The new payroll** uses `PAYROLL_PORT`. Payroll says what an amount is (the pay of a part, PF that is owed, a payment) and at which shop,
and never which account is debited; Accounting maps it in `payroll-voucher-lines.ts` and implements the port in
`payroll-ledger.adapter.ts`. The accounts that payroll needs are in no chart template: they are made when a company starts the new
payroll, when it sets up its books after that, and before a first entry. No text of an entry holds a name or says whose run it is.

## The exceptions that exist today

`CROSS_OWNER_WRITES` has 26 folder-and-table pairs, and `LEDGER_READS_OUTSIDE_ACCOUNTING` has 5 files. Both lists
may only shrink: the spec compares them with what the source does, in both directions, and pins the size of the
first as `CROSS_OWNER_WRITE_LIMIT`. Adding an entry means raising that number in the same pull request, which is
the point: it needs the same review as a new dependency between two apps.

The larger ones, as a guide to what a cross-owner write looks like:

- A generated PDF is recorded on the document it was made for (`common/pdf` writes ten document headers).
- Posting an invoice queues its e-invoice request in the same transaction (`modules/accounting` writes
  `EinvoiceDocument`).
- TDS reads the TDS accounts' balances from the ledger (`modules/compliance/tds`).

## Why not separate schemas

Splitting the database by app would need cross-schema foreign keys or none at all, and every document already
joins products, parties, tax and stock in one transaction. One schema with ownership that a test enforces keeps
those transactions and still stops the apps from growing into each other. Separate schemas are not planned.
