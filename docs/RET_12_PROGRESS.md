# RET-12 verified progress

Repository: Tharun-code-08/Softdigit-IMS. Base: `deploy`.
Branch: `feature/ret-12-store-consolidated-reports`. PR: created on completion (see final section).

## Delivered in this take-over (continuation of the Codex implementation)

### Backend reports (`apps/api/src/modules/reports`)
All dispatch through the governed `GET /reports/enterprise` endpoint with the same
server-side store authorization (`resolveShopIds`, `assertShopScope`):

- Consolidated dashboard (`consolidated-dashboard`): KPIs aggregated per currency only
  (never mixing currencies), store ranking, daily trend, top 10 products (invoice facts),
  customer/supplier outstanding, cash-closing summary, returns analysis by store per
  currency (unlinked credits shown as `UNLINKED`), inventory valuation per category.
- Store comparison (`store-comparison`): rewritten to key invoices, credit notes and
  purchase orders per (store, currency); inventory valuation moved to a separate section
  because it carries no currency. Fixed the Postgres column bug (`order_date` → `po_date`,
  revalidated live).
- Invoice-based product and category sales (`product-sales`, `category-sales`): sales
  lines derived from non-draft/non-void invoices joined to their sales order. Double
  counting is impossible by invariant (an order can only have one non-void invoice —
  enforced by `invoices.service.ts` and verified in the dev database). Returns subtract
  stored `customer_return_items.line_value` of POSTED/DONE returns; manual invoices
  without order lines are reported under `reconciliation.manualInvoiceCount/Total`
  instead of being estimated. Strict date/pagination validation mirrors daily sales.
- Daily sales (Codex, revalidated): invoice header facts excluding DRAFT/VOID, credits
  counted once, cash/UPI/card/other receipt collections, receipt-only days retained,
  strict calendar-date validation, bounded pagination.
- Sales/purchase returns, product performance, stock movement, low stock, inventory,
  customer/supplier outstanding, cash-closing history: all real-data backed (existing
  implementation verified against sources and connected end-to-end).
- GST summary (`gst-summary`): historical line values and credit-note reversals,
  enterprise selection narrows (never widens) authorized stores.

### Exports (`GET /reports/enterprise/export`)
- `format=csv` (default), `format=excel` (SpreadsheetML `.xls`; every cell string-typed so
  text formulas cannot execute), `format=pdf` (existing pooled HTML→PDF engine).
- All formats export exactly the authorized rows/sections; multi-section payloads keep
  section markers; values are escaped for CSV/XML/HTML. Clubs work through the
  authenticated endpoint (no token in URL); safe handling via the bounded pagination of
  each report (limits 50-500 rows/page).

### Frontend (`apps/web/src/pages/EnterpriseReportsPage.tsx`)
- Report selector extended with consolidated-dashboard, product-sales, category-sales.
- Consolidated KPI cards, charts (recharts): trend lines for daily sales/dashboard,
  ranked bars for store comparison, product/category sales, product performance,
  outstanding; GST by-rate bars when a GST report has no rows.
- Store-row drill-down narrows the whole request to one store (server re-authorizes).
- Object-shaped sections render as separate tables (`rows · rows`, `rows · valuation`, ...).
- CSV, Excel and PDF export buttons use the authenticated client with matching filters.
- Windows of every paginated report share Previous/Next with total-count awareness.
- Playwright regression spec `apps/web/e2e/enterprise-reports-ret12.spec.ts`.

## Validation evidence (all executed 2026-11-06)

- Focused reporting suites: 7 suites / 46 tests passing (store scope, dispatch/security,
  daily sales, settlement/closing, CSV safety, product-sales boundaries, export safety).
- Full API unit suite: 179 suites passed, 1306 passed / 10 skipped (pre-existing skips).
- Web tests: 153 passed. Web lint clean. API lint clean.
- Web production build: success. API production compile (isolated outDir
  `apps/api/.validation-build`, gitignored): exit 0.
- `npx prisma validate` and `npx prisma migrate status`: schema valid, 146 migrations,
  database up to date — no migration required (all raw SQL filters already covered by
  existing indexes: invoice header (shop, invoice_date)/(shop, status, invoice_date),
  credit notes (shop, credit_date), payment receipts (shop, receipt_date), POs
  (shop, po_date), supplier bills (shop, status, bill_date), customer/supplier returns
  (shop, return_date), closing sessions unique (shop, closing_date)).
- `git diff --check`: clean.

### Financial reconciliation against source tables (dev database)
Source aggregates from PostgreSQL (12 invoices, all non-DRAFT/VOID):

- Invoice totals 40194.00, tax 0.00, paid 20725.20, credited 0.00 → outstanding 19468.80.
- Payment receipts joined to non-void invoices: 20725.20 (cash 4747.20).
- Invoice-line values via sales orders: 36 lines / 40194.00; no sales order has more than
  one non-void invoice (0 rows) — invoice product aggregation cannot double count.

API responses matched every source aggregate exactly:
- daily-sales: transactions 12/12, net sales 40194.00/40194.00, collections 20725.20/20725.20.
- product-sales: sales value 40194.00/40194.00.
- store-comparison: net sales 40194.00/40194.00; valuation 203004.80 separate section.
- customer-outstanding: invoiced 40194.00/40194.00, paid 20725.20/20725.20,
  outstanding 19468.80/19468.80.

### Security regression (live API, real token)
- `shop_ids`/`shop_id`/drill-down with foreign store UUIDs → HTTP 403 on overview,
  daily-sales and gst-summary before any report query runs.
- Store-scoped users resolve only their assigned store (unit-tested in
  reports.store-scope.spec.ts); GST store selection narrows, never widens.

### Browser verification (Playwright, real UI + API, dev servers on 5200/3000)
`enterprise-reports-ret12.spec.ts` (5/5): consolidated KPI grid renders from the live
API; product-sales table renders with the reconciliation note; store comparison renders
and drill-down narrows the request to one store (`1 selected stores`); Excel export
downloads a `.xls` file; the full existing e2e suite (12/12) also passes.

## Remaining known limitations (out of scope for RET-12 acceptance)
- Manual invoices without sales-order lines carry a header total only; they are counted
  and disclosed instead of spread across products.
- Supplier bills have no currency column; supplier outstanding stays per store/currency
  of record rather than consolidating currencies.
- Credit notes without an invoice link are reported as `UNLINKED` currency entries.
