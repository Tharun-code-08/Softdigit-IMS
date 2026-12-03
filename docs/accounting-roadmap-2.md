# Accounting roadmap 2: gaps against ERPNext v16

As of 2026-11-20. Base: `deploy` at #538.

The first accounting roadmap (slices 1.1 to 8.2d, #404 to #487) is complete, as are apps plan S0.1 to S15 and go-live gate 2. This page records what is still missing compared with ERPNext v16 and India Compliance, and the order to build it in. Keep it up to date as slices land: mark the status and add the PR number.

## What is already covered

Everything in the ERPNext Accounting workspace has a counterpart here, except the gaps below:

- Chart of accounts (India template), fiscal years, periods, cost centers, account merge.
- Append-only general ledger with self-checking vouchers, repost, ledger health.
- Journal entries with maker-checker approval, recurring journals.
- Sales and purchase documents posting to the ledger: invoices, credit and debit notes, supplier bills, receipts, supplier payments, stock documents, cost of sales, store closing.
- Payment entries with allocation, reconciliation, unreconcile and approval limits; payment terms, credit limits, modes of payment; payment requests, payment orders, statement runs, late fees.
- Aging, party balances, party ledgers.
- GST masters, tax rules, item and HSN rates, cess, place of supply, reverse charge, input tax credit eligibility.
- GST registers, HSN summary, GSTR-1 (B2B, B2CL, B2CS, CDNR, CDNUR, nil, HSN, documents) and GSTR-3B, with portal JSON.
- E-invoicing and e-way bills through a GST portal provider (mock today), GSTIN lookup.
- TDS sections, thresholds, lower deduction certificates, TDS on advances, TDS computation report.
- Bank accounts, statement import, reconciliation, auto-match, bank rules, clearance summary, cheque printing, bank guarantees.
- Year-end closing and reopening, lock-through, monthly period-lock reminder.
- Exchange rates with a stale-rate guard, foreign-currency sales and purchases, revaluation.
- Deferred revenue and expense, budgets with monthly distribution, fixed assets with book and Income Tax depreciation, disposal.
- Customer subscriptions, share register, invoice discounting, opening balances and opening invoices.
- Profit and loss, balance sheet, cash flow, trial balance, general ledger, financial ratios, profitability, gross profit, statements by shop, custom statements.

Each of the 22 findings in the ERPNext Accounting Module Audit (13 Nov) also has a counterpart here, such as the tax identity readiness check, supplier invoice uniqueness, period locks, maker-checker approval and MFA for accountants.

## Gaps, most valuable first

| # | Gap | Why it matters | Value | Size |
|---|---|---|---|---|
| 1 | GSTR-2B purchase reconciliation | Input tax credit may only be taken on invoices that appear in the supplier-filed GSTR-2B (section 16(2)(aa)). Today GSTR-3B table 4 takes credit straight from the books, so it can claim credit the portal will not allow. | High | L |
| 2 | Exports, SEZ supplies and imports | No zero-rated sales (under LUT, or with IGST paid), no GSTR-1 EXP or SEZ tables, no Bill of Entry for import IGST. GSTR-3B 3.1(b) and 4(A)(1) stay at zero. | High for exporters and importers | L |
| 3 | TDS challans and Form 26Q | TDS is worked out and posted, but there is no record of paying it to the government (BSR code, challan number, date), and no quarterly 26Q data or Form 16A tracking. | Medium-high | M |
| 4 | Accounting dimensions | Only shop and cost center. ERPNext lets a company add its own dimensions (project, department) on every line, with reports and budgets by them. | Medium | L |
| 5 | Group consolidation | Accounts can now belong to several companies (multi-workspace 4a to 4e), but there is no consolidated trial balance, profit and loss or balance sheet, and no inter-company invoices or eliminations. | Medium | L |
| 6 | Reports pack | Missing: item-wise sales and purchase registers, sales and purchase invoice trends, payment period based on invoice date, received-not-billed and delivered-not-billed, voucher-wise balance. | Medium | M |
| 7 | Common party accounting | A customer who is also a supplier cannot have one balance netted against the other. | Low-medium | S |
| 8 | Asset lifecycle | The chart has Capital Work in Progress, but nothing capitalises it. No asset value adjustment or impairment, and no moving an asset between shops. | Low-medium | M |
| 9 | Exchange rates fetched automatically | Rates are typed in by hand; ERPNext fetches them daily. | Low | S |
| 10 | GST on advances received | GSTR-1 AT and ATADJ tables. Mostly matters for services, since advances for goods carry no GST. | Low | M |
| 11 | TCS on sales | The chart has TCS Receivable and Payable, but nothing collects it. Only a few goods still attract it. | Low | S |
| 12 | Journal entry templates, chart of accounts import | Conveniences. Recurring journals and the India template cover most of it. | Low | S |

Pricing rules, coupons, loyalty programs and shipping rules belong to ERPNext's Selling module, not Accounting, so they are left out here.

## Slices

Numbered after the first roadmap's 8.2d.

| Slice | What it delivers | Status |
|---|---|---|
| 9.1 | GSTR-2B import and matching against supplier bills: upload the portal's JSON, match by supplier GSTIN, invoice number and date, compare taxable value and tax, list matched, mismatched, missing in the books and missing in 2B; link or accept by hand. | PR #539 |
| 9.2 | GSTR-3B table 4 from the month's GSTR-2B (CBIC Circular 170/02/2022): 4(A)(5) as the 2B shows it; 4(B)(2) for its credit notes, documents not in the books and tax above the bill; 4(B)(1) for matched bills' blocked credit; 4(D)(2) for credit not available; credit in the books not yet in a 2B held back. 4(D)(1) reclaims are not tracked yet. | PR #541 |
| 9.3 | Exports, supplies to SEZs and deemed exports: an invoice type (with IGST or under a letter of undertaking), letters of undertaking per GSTIN and year, the country, port and shipping bill (addable after issue), the rule 46 endorsement on the PDF, GSTR-1 table 6A, SEZ and deemed-export invoice types and notes, GSTR-3B 3.1(b). | PR #542 |
| 9.3b | E-invoices for exports, SEZ supplies and deemed exports (supply types EXPWP, EXPWOP, SEZWP, SEZWOP, DEXP; an export's buyer as URP, state 96; export details; a foreign-currency export in rupees; the buyer's SEZ registration checked when looked up), and e-way bills for exports billed to "Other Country" and delivered to the port. | PR #549 |
| 9.4 | Imports. A bill of entry records its number, date and port, the overseas supplier's bill it clears (optional) and lines with HSN code, assessable value, customs duty, IGST and cess. It posts Dr Input IGST and Cess (the credit that may be taken) and Customs Duty (the duty and any blocked credit), Cr Customs Duty Payable or the bank it was paid from, and can be voided. Its IGST and cess are GSTR-3B 4(A)(1), with blocked credit in 4(B)(1); it is in the purchase register and the inward HSN summary. A supplier bill can be marked an import, from a supplier outside India (by default when it is in a foreign currency or the supplier's country is not India). Its goods then carry no GST (the IGST is on the bill of entry), and under reverse charge it is an import of services: 4(A)(2) and 3.1(d). | PR #550; review fixes PR #557 |
| 9.4b | GSTR-2B's import sections read: IMPG (bills of entry for goods from abroad) and IMPGSEZ (goods from SEZ units, with the unit's GSTIN). They are matched to the books' bills of entry by port, number and date, with IGST and cess compared, and linked, unlinked or accepted by hand as invoices are. With the month's 2B, 4(A)(1) is its import IGST and cess: bills of entry in no 2B yet are held back, imports the books lack are reversed in 4(B)(2), and matched ones' blocked credit is 4(B)(1). | PR #554; review fixes PR #557 |
| 9.5 | TDS challans and Form 26Q. A challan (ITNS 281) records the TDS paid: its BSR code, serial number and date, the nature of payment (a TDS section), minor head and assessment year, and the TDS, surcharge, cess, interest, fee and other paid. It posts Dr TDS Payable (and Interest and Fees on Taxes), Cr the bank, and is voided, never changed. The deductions it paid (bills' and advances' TDS, each whole to one challan) are matched to it; a bill or advance whose TDS a challan paid is not voided or cancelled. The company's TAN is kept. Form 26Q's quarterly data: the deductor, the challans, and each deduction with its challan and reason (A for a lower deduction certificate, C for no PAN), with warnings for TDS on no challan, late payment (interest at 1.5% a month), challan TDS matched to nothing and a missing TAN; as CSV. Form 16A certificates are recorded per supplier and quarter. The FVU file for TRACES is not generated. | PR #561; review fixes PR #562 |
| 9.6 | Fetch GSTR-2B through the GST portal provider instead of uploading it. Waits for a real provider: only the mock exists. | Not started |
| 9.7 | GSTR-3B 4(D)(1). A GSTIN's month is marked as filed (date, ARN): that keeps table 4 as shown and, document by document, the credit reversed under 4(B)(2) that may be taken back (a GSTR-2B document not in the books, or tax above the bill; not credit notes or amendments down), and what the month took back. A later month whose credit comes from its GSTR-2B takes back what those documents no longer reverse (bill booked by that month and matched, mismatch accepted or corrected), less what was taken back already, in 4(A)(5) and 4(D)(1), with the documents listed; not when the bill's own month took its credit from the books. Months are marked in order; only the latest is undone, with a reason, and the audit log keeps what it held. A reclaim ledger per GSTIN (reversed, taken back, balance) and a warning when 4(D)(1) is above the balance plus the month's 4(B)(2). Not done: an opening balance from before the app, reversing again credit taken back and then lost (named, to do by hand), and taking back in a month filed from the books. | PR #750 |
| 10.1 | Accounting dimensions on journal, invoice and bill lines, with reports and budgets by dimension. Split in three: 10.1a (masters, journals, reports), 10.1b (invoices and bills), 10.1c (budgets). | 10.1a PR #751; 10.1b PR #752; 10.1c in progress |
| 10.1a | Dimensions set up under Accounting (at most five per company, such as Project or Department), each with values that can be made inactive; anything used cannot be deleted. Journal entry and recurring journal lines carry a value per dimension, checked on the server (the company's, in use); a dimension can be required on income and expense lines, for entries saved from then on and not on opening balances. The ledger keeps each line's values in an append-only table written in the posting transaction (database triggers refuse edits and rows added later), and a reversal carries the same values. Reports: the trial balance, profit and loss and general ledger filter by one value (or no value), and the profit and loss can show one column per value, one for no value, and the total. Set-up needs accounting:close, reports accounting:report; every plan with accounting has it. Not done: invoices, bills and other documents (10.1b), budgets by dimension (10.1c), values under values. | PR #751 |
| 10.1b | Invoices (and debit notes), credit notes and supplier bills carry dimension values, and a bill line can have its own over the bill's. Their vouchers put them on income and expense lines only: Sales and Deferred Revenue on an invoice, Sales Returns on a credit note, each line's account (or Deferred Expense) on a bill, the price variance on a bill from a goods receipt; Debtors, Creditors and tax lines stay untagged. A credit note against an invoice starts from the invoice's values (a customer return's credit note takes its sale's); deferred revenue and expense are recognized month by month with them; a void or repost reverses and posts them again. Values are checked on the server (the company's, of the dimension named, in use) but never required on documents, so POS, imports and the phone app are unaffected; the required rule stays on journals. A value used on any document cannot be deleted. Website: pickers on the invoice, credit note and both bill forms (and per line on expense bills), values on their detail pages. Not done: cost of goods sold (posted by deliveries, not invoices), POS and other postings, supplier returns, and pickers in the phone app. | PR #752 |
| 10.1c | A budget can be for one dimension value within its cost center, such as project P-1 (or none, for all its lines, as before). It is then checked against, and reported with, only the ledger lines carrying that value: journals and supplier bills are stopped or warned when they post, a journal sent for approval is warned ahead, and the budget variance (and its CSV) shows the value and can show one value's budgets only. One live budget per cost center, value and year, so a cost center can have its own budget beside one per project; an active budget keeps its value. A value chosen must be the company's and in use; a value or dimension any budget uses cannot be deleted. Website: a value picker on the budget form (offered only when the company has dimensions), the value on the budget list and months, and a filter on the budget variance. Not done: one budget per value of a dimension in one go, and budgets by two values at once. | In progress |
| 10.2 | Group consolidation across companies, with inter-company eliminations. | Not started |
| 10.3 | Common party accounting by a contra voucher. | Not started |
| 11.1 | Reports pack (gap 6). | Not started |
| 11.2 | Exchange rates fetched daily from a provider. | Not started |
| 11.3 | Asset lifecycle: capitalising work in progress, value adjustment, movement between shops. | Not started |

Gaps 10 to 12 wait until a customer needs them.
