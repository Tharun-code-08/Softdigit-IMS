# Trial / Pro / Plus: detailed split

Status: everything in this document is implemented except support priority, which is not in code.

Numbers marked **(set)** were given by the product owner; the rest are suggestions to confirm.

Prices stay as they are: Trial free for 7 days, Pro ₹399/month (₹349 yearly), Plus ₹599/month (₹549 yearly).

## 1. Limits

| Limit | Trial | Pro | Plus | How it is enforced |
|---|---|---|---|---|
| Users | 1 **(set)** | 3 **(set)** | 5 **(set)** | Config (`PLAN_LIMITS.maxUsers`) |
| Warehouses / shops | 1 | 2 | 5 | Config (`maxWarehouses`) |
| SKUs | 100 | 2,000 | 5,000 **(set)** | Config (`maxSkus`); a SKU is an active product in one shop, so a product stocked in two shops counts twice |
| Integration connections | 0 | 1 | 3 | Config (`maxIntegrations`) |
| Bank accounts | 1 | No cap | No cap | trial cap (section 7) |
| Custom fields per module | 5 | 20 | 100 | `CUSTOM_FIELDS_PER_MODULE`; fields over the cap after a downgrade stay |
| Softdigit address (send quotes and invoices from `name@mail.softdigitconsulting.com`), emails a day | No | 200 **(set)** | 500 **(set)** | `workspace_mail` and `WORKSPACE_MAIL_DAILY_CAP`; after a downgrade the address stops sending and the workspace's own mail server is used |

Plus is capped on everything; no plan is unlimited **(set)**.

## 2. Data import

| Limit | Trial | Pro | Plus |
|---|---|---|---|
| Rows per file | 500 | 5,000 | 20,000 |
| File size | 2 MB | 10 MB | 25 MB |
| Imports per month | 10 | 100 | 500 |
| Imports running at once | 1 | 3 | 5 |
| Import types (products, suppliers, customers, opening stock, opening balances) | All | All | All |
| Industry templates | Yes | Yes | Yes |

All config (`IMPORT_LIMITS`). A trial must be able to onboard, so every import type stays open.

## 3. Inventory

| Module | Trial | Pro | Plus | Gate today |
|---|---|---|---|---|
| Dashboard | Yes | Yes | Yes | None needed |
| Products, suppliers, customers | Yes | Yes | Yes | None needed |
| Storage locations | Yes | Yes | Yes | None needed |
| Receive stock, send stock, returns | Yes | Yes | Yes | None needed |
| Stock transfers | Yes | Yes | Yes | None needed |
| Warehouse view, stocktake | Yes | Yes | Yes | None needed |
| Print labels (barcodes) | Yes | Yes | Yes | None needed |
| Notifications | Yes | Yes | Yes | None needed |
| Price lists and pricing rules | No | Yes | Yes | `pricing` |
| Customer groups, territories, sales persons | No | Yes | Yes | `customer_groups` |
| Serial numbers | No | Yes | Yes | `serials` |
| Dispatch (reserve, pick, deliver) | No | No | Yes | `dispatch` |
| Approvals and workflows | Yes | Yes | Yes | None: approvals stay on every plan (decided 2026-11-26) |
| POS | No | Yes | Yes | `pos` |

## 4. Purchasing

| Module | Trial | Pro | Plus | Gate today |
|---|---|---|---|---|
| Purchase orders | Yes | Yes | Yes | `purchase_orders` |
| Quote requests (RFQs) | Yes | Yes | Yes | `rfqs` |
| Contracts | No | Yes | Yes | `contracts` |
| Supplier portal | No | Yes **(set)** | Yes | `supplier_portal` (same feature as `vendor_portal`) |

## 5. Sales

| Module | Trial | Pro | Plus | Gate today |
|---|---|---|---|---|
| Sales quotations | Yes | Yes | Yes | `sales_quotations` |
| Sales orders | Yes | Yes | Yes | `sales_orders` |
| Invoices and credit notes | 25 documents | Yes | Yes | `invoices`; the cap is new code |
| Customer payments | 25 documents | Yes | Yes | `payments`; the cap is new code |
| E-way bills | No | Yes | Yes | `eway_bills` |

## 6. Reports

| Item | Trial | Pro | Plus | Gate today |
|---|---|---|---|---|
| Standard stock, sales and finance reports | On screen only | Yes | Yes | `reports` |
| Export (CSV / PDF) | No | Yes | Yes | `report_export` (decided 2026-11-26) |
| Enterprise reports | No | No | Yes | `enterprise_reports` (reads too) |

## 7. Accounting

Implemented with two plan features on top of `accounting` (which every plan has):
`accounting_standard` (Pro and Plus) and `accounting_advanced` (Plus only). Like every plan
gate they refuse writes and keep reads open, except reports, where reading is the feature.

| Area | Trial | Pro | Plus | Gate |
|---|---|---|---|---|
| Chart of accounts, setup, opening balances | Yes | Yes | Yes | `accounting` |
| Fiscal years | 1 | Yes | Yes | trial cap |
| Sales invoices + credit notes | 25 documents | Yes | Yes | trial cap |
| Supplier bills | 25 documents | Yes | Yes | trial cap |
| Payments (customer, supplier, payment entries together) | 25 documents | Yes | Yes | trial cap |
| Journal entries (made by hand) | 10 documents | Yes | Yes | trial cap |
| Bank accounts | 1 | Yes | Yes | trial cap |
| Trial balance, general ledger, P&L, balance sheet | Yes | Yes | Yes | `accounting` |
| Party ledger, party balances, aging | Yes | Yes | Yes | `accounting` |
| GST setup and GST registers, GST portal set-up | Yes | Yes | Yes | `accounting` |
| Payment terms, modes of payment | Yes | Yes | Yes | `accounting` |
| Bank reconciliation, bank rules, bank clearance | No | Yes | Yes | `accounting_standard` |
| Cheques | No | Yes | Yes | `accounting_standard` |
| TDS (deduction, challans, 26Q) | No | Yes | Yes | `accounting_standard` |
| GSTR-2B matching, bills of entry | No | Yes | Yes | `accounting_standard` |
| Cash flow statement | No | Yes | Yes | `accounting_standard` (reads too) |
| Collections and late fees | No | Yes | Yes | `accounting_standard` |
| Recurring journals | No | No | Yes | `accounting_advanced` |
| Budgets and budget variance | No | No | Yes | `accounting_advanced` |
| Fixed assets and depreciation | No | No | Yes | `accounting_advanced` |
| Deferred revenue / expense | No | No | Yes | `accounting_advanced` |
| Exchange rates and FX revaluation | No | No | Yes | `accounting_advanced` (reading rates stays open) |
| Bank guarantees, payment orders | No | No | Yes | `accounting_advanced` |
| Invoice discounting, shares, customer subscriptions | No | No | Yes | `accounting_advanced` |
| Analysis reports, custom statements | No | No | Yes | `accounting_advanced` (reads too) |
| E-invoicing | No | No | Yes | `accounting_advanced`, once a real GSP is live |

Trial document caps count per company. Opening invoices and bills, and journal entries made by
the opening-balance tools, are not counted. Reports are not view-only on the trial: exports are
still part of the report-export slice.

## 8. Admin and platform

| Item | Trial | Pro | Plus | Gate today |
|---|---|---|---|---|
| Company settings, standard roles | Yes | Yes | Yes | None needed |
| Audit logs + custom roles (RBAC) | No | No | Yes | `audit_rbac` |
| API access (API keys, outbound webhooks) | No | No | Yes | `api` |
| Integrations | No | 1 | 3 | `integrations` + limit |
| Backups | No | Manual (download or email) | Scheduled + Google Drive | `backups`, `backup_automation`; a schedule saved on Plus stops running after a downgrade |
| Form studio, extensions | No | No | Yes | `customization`; installed extensions keep running on any plan |
| Web, mobile and desktop apps | Yes | Yes | Yes | None needed |
| Support | Standard | Standard | Priority | Not in code |

## 9. Rules

- **Trial ends:** the workspace becomes read-only until a paid plan starts (already works this way).
- **Over a limit after this ships:** existing data is kept; only new additions are blocked until the workspace is under the cap or upgrades.
- **Existing paying customers:** the pricing page says switching plans never adds or removes features. Keep their current access until renewal, or longer.
- **Downgrade Plus to Pro:** stays support-only, as today.
- **Platform admin overrides:** per-company import limits already exist; add the same for users, shops and SKUs so support can lift a cap.

## 10. Work needed

1. **Config only (done):** limits, import limits and the 15 existing gate keys in `apps/api/src/common/plans/plan-config.ts`, mirrored in `apps/web/src/lib/plans.ts` and the pricing cards. The seeded development company is on Plus so the demo data (3 shops, 4 users) fits.
2. **New gate keys (done):** the point of sale, e-way bills, price lists, customer groups and serial numbers start at Pro; dispatch is Plus only. A plan gate refuses writes and keeps reads open, so a company that downgrades still sees what it made. The web app shows an upgrade prompt naming the plan that includes the module.
   - **Approvals stay on every plan** (decided 2026-11-26). Stocktakes, material requests, journal entries and payment entries raise approval requests, and gating them would have meant skipping the approval step on Trial and Pro.
   - **Report export starts at Pro** (decided 2026-11-26): the trial sees every report and list on screen but cannot download them. In the browser every list and report CSV goes through one check (`lib/export-gate`), which shows why instead of downloading; on the server the report CSVs a trial could reach are gated by `report_export`. Documents (invoice, credit note, PO, e-way bill and statement PDFs), backups, import templates and import results stay downloadable on every plan.
   - Enterprise reports, form studio and extension management: done (Plus only).
3. **New code (larger):** accounting sub-feature gates, trial document caps, custom-field caps and manual vs scheduled backups (done). Report export: done (section 10, below).
4. **Tests:** unit and e2e specs that now expect "every plan has everything" (plan-config, plan-feature guard, plan-limit race, module registry).

## 11. Open decisions

- Confirm the suggested numbers (shops, integrations, bank accounts, import sizes, trial document caps).
- Is the AI assistant a plan feature, and on which plan?
- Does a multi-workspace owner need a cap on the number of workspaces per plan?
- Grandfathering period for customers who paid under "every plan includes everything".
