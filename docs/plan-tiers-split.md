# Trial / Pro / Plus: detailed split

Status: steps 1 and 2 of section 10 are implemented: the limits in sections 1 and 2, the gates
that already had a key, and new gates for the point of sale, e-way bills, price lists, customer
groups, serial numbers and dispatch. Rows still marked "New gate key" or "new code" are
proposals, so until they ship those features follow the nearest existing gate (for example
reports can be exported on the trial, and backups on Pro can be scheduled).

Numbers marked **(set)** were given by the product owner; the rest are suggestions to confirm.

Prices stay as they are: Trial free for 7 days, Pro ₹399/month (₹349 yearly), Plus ₹599/month (₹549 yearly).

## 1. Limits

| Limit | Trial | Pro | Plus | How it is enforced |
|---|---|---|---|---|
| Users | 1 **(set)** | 3 **(set)** | 5 **(set)** | Config (`PLAN_LIMITS.maxUsers`) |
| Warehouses / shops | 1 | 2 | 5 | Config (`maxWarehouses`) |
| SKUs | 100 | 2,000 | 5,000 **(set)** | Config (`maxSkus`); a SKU is an active product in one shop, so a product stocked in two shops counts twice |
| Integration connections | 0 | 1 | 3 | Config (`maxIntegrations`) |
| Bank accounts | 1 | 2 | 5 | New code |
| Custom fields per module | 5 | 20 | 100 | New code (one cap of 100 today) |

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
| Approvals and workflows | No | No | Yes | Not gated yet: see section 10 |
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
| Standard stock, sales and finance reports | View only | Yes | Yes | `reports` |
| Export (CSV / PDF) | No | Yes | Yes | Not gated yet: see section 10 |
| Enterprise reports | No | No | Yes | New gate key |

## 7. Accounting

The module has one on/off gate (`accounting`). Every sub-feature row below is new code.

| Area | Trial | Pro | Plus |
|---|---|---|---|
| Chart of accounts, fiscal year, opening balances | Yes, 1 fiscal year | Yes | Yes |
| Supplier bills | 25 documents | Yes | Yes |
| Supplier payments, payment entries | 25 documents | Yes | Yes |
| Journal entries | 10 documents | Yes | Yes |
| Trial balance, general ledger, P&L, balance sheet | View only | Yes | Yes |
| Party ledger, party balances, aging | View only | Yes | Yes |
| GST setup and GST registers | Yes | Yes | Yes |
| Payment terms, modes of payment | Yes | Yes | Yes |
| Bank reconciliation, bank rules, bank clearance | No | Yes | Yes |
| Cheques | No | Yes | Yes |
| TDS (deduction, challans, 26Q) | No | Yes | Yes |
| GSTR-2B matching, bills of entry | No | Yes | Yes |
| Cash flow statement | No | Yes | Yes |
| Collections and late fees | No | Yes | Yes |
| Recurring journals | No | No | Yes |
| Budgets and budget variance | No | No | Yes |
| Fixed assets and depreciation | No | No | Yes |
| Deferred revenue / expense | No | No | Yes |
| Multi-currency and FX revaluation | No | No | Yes |
| Bank guarantees, payment orders | No | No | Yes |
| Invoice discounting, shares | No | No | Yes |
| Custom statements, analysis reports | No | No | Yes |
| E-invoicing, GST portal | No | No | Yes, once a real GSP is live |

## 8. Admin and platform

| Item | Trial | Pro | Plus | Gate today |
|---|---|---|---|---|
| Company settings, standard roles | Yes | Yes | Yes | None needed |
| Audit logs + custom roles (RBAC) | No | No | Yes | `audit_rbac` |
| API access (API keys, outbound webhooks) | No | No | Yes | `api` |
| Integrations | No | 1 | 3 | `integrations` + limit |
| Backups | No | Manual | Scheduled + Google Drive | `backups`; manual vs scheduled is new code |
| Form studio, extensions | No | No | Yes | New gate key |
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
   - **Approvals are not gated.** Stocktakes, material requests, journal entries and payment entries raise approval requests; refusing approve or reject on Trial and Pro would leave those documents stuck. Gating approvals needs a rule for what a plan without them does instead (skip the approval step), which is a behaviour change to decide first.
   - **Report export is not gated.** Only one export runs on the server; the rest are built in the browser by three helpers used across about 18 pages, and list exports (products, suppliers) share them. It needs its own slice and a decision on whether list exports count.
   - Still open: enterprise reports, form studio / extensions.
3. **New code (larger):** accounting sub-feature gates, trial document caps, bank-account and custom-field caps, manual vs scheduled backups.
4. **Tests:** unit and e2e specs that now expect "every plan has everything" (plan-config, plan-feature guard, plan-limit race, module registry).

## 11. Open decisions

- Confirm the suggested numbers (shops, integrations, bank accounts, import sizes, trial document caps).
- Is the AI assistant a plan feature, and on which plan?
- Does a multi-workspace owner need a cap on the number of workspaces per plan?
- Grandfathering period for customers who paid under "every plan includes everything".
