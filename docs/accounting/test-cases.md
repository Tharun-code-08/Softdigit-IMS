# Accounting module: test cases

Code tested: `f7503e21` (origin/deploy, 13 Dec 2026), on a local throwaway database.

How to read the **Cover** column:

- **API**: an existing server test in `apps/api/test/accounting-*.e2e-spec.ts` exercises the rule (matched by keyword, not re-read line by line). It does not click any screen.
- **API?**: not confirmed in a test; treat as not covered.
- **Browser**: a repository test in `apps/web/e2e/accounting/` (`npm run test:e2e:accounting`, see its README).
- **Unit**: a calculation rule with its own unit test.
- **Open**: no test yet.

Every case also has to pass three screen rules: no console error, no failed request, no sideways scroll at 1920, 1366, 768 and 375 px.

## Results of 13 Dec 2026, before the fixes

| Check | Result |
|---|---|
| Server end-to-end tests, Accounting (72 files) | 108 of 108 pass (3 needed the test mail setting CI uses) |
| Server unit tests, Accounting (49 files) | 319 of 319 pass |
| Web component tests, Accounting (44 files) | 206 of 206 pass |
| Open all 58 Accounting and Compliance pages, 1366 px and 768 px, with data | All load, no sideways scroll; group reports with no group makes one failing request (screen explains it) |
| Fill and save forms in the browser | 28 forms or actions accepted by the server |
| Wrong input | Unbalanced journal, duplicate account code, repeat bank import, reversed dates: handled. Negative amount: minus sign dropped (F-3) |

Not checked: PDF downloads, the desktop app, roles other than Owner, the Trial plan screens, approval by a second user in the browser, two companies in one group, GST portal calls.

### Forms saved in the browser
Account, journal post and cancel, dimension, payment terms, mode of payment, bank account, statement import, auto match,
customer receipt, supplier payment, exchange rate, cheque layout, bank guarantee, month lock and reopen, asset categories,
asset draft, budget draft, recurring journal and run, subscription plan, share class, shareholder, custom statement,
company group, ledger health run, next fiscal year.

## Findings

| ID | Severity | What happened | State |
|----|----------|---------------|-------|
| F-1 | High | Books could be activated with stock, open invoices or cash never entered as opening balances. The warning was general and cleared after any one opening entry; activation cannot be undone. Demo: stock report ₹1,55,695, balance sheet ₹770. | Fixed: each missing figure is named with its amount, and activating asks for a tick. Still a warning, not a block. |
| F-2 | Low | Home "Profit this month" rounded to the rupee and then printed .00: (₹3,255.00) for −3,255.42. | Fixed |
| F-3 | Medium | Typing -5 in an amount became 5 with no message, and the entry could be posted. | Fixed: the minus is refused with a message, in every Accounting and Compliance amount box. |
| F-4 | Low | A new journal showed "An entry needs at least two lines" before anything was typed. | Fixed |
| F-5 | Low (narrow timing) | A stock revaluation queued before activation and processed after it charged ₹770 to Cost of Goods Sold for issues the books never charged. | Fixed: that part goes to Temporary Opening. |
| F-6 | Medium | "Books active from …" and the messages of the three quick fixes on the activation checklist never appeared. | Fixed |
| F-7 | Low | Deleting a draft journal asked the server for the deleted entry again (two 404s). | Fixed |
| Q-1 | Decision | A customer advance shows as negative Debtors on the balance sheet, not as a liability. | Unchanged |
| Q-2 | Decision | An account with a balance can be switched off. It takes no new entries and its balance stays in the reports. | Unchanged |
| Q-3 | Decision | A journal with the same account on both sides is accepted without a warning. | Unchanged |
| Q-4 | Decision | An accountant can change the books setup (PAN, chart of accounts, month locks): the role carries `accounting:close`. The test case expected a refusal. | Unchanged |
| X-1 | Dev tool | `npm run db:seed:demo` stops at the first POS sale ("Payment total must equal invoice total"). | Open |

## 1. Books setup and activation

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| SET-01 | Set up books for a new company | India chart, fiscal year, periods, default accounts created once | API |
| SET-02 | Press set up twice | Second call refused, nothing duplicated | API |
| SET-03 | Activate with no PAN | Blocked, checklist says why | API |
| SET-04 | Activate with no bank account | Blocked | API |
| SET-05 | Activate when ready | Books ACTIVE from today | API |
| SET-06 | Activate with stock on hand and no opening entry | Each missing figure is named with its amount | Browser |
| SET-07 | Activate after posting only one opening entry (for example cash) | Stock and open invoices still warned about | API (each figure is checked on its own) |
| SET-08 | Change a default account after activation | Refused | API |
| SET-09 | Switch the Accounting module off after activation | Refused at publish | API |
| SET-10 | Trial plan opens Accounting | Shown locked, no data call succeeds | Browser (the plan answer is stubbed), API |
| SET-11 | Starter/Growth plan opens every page | All Accounting pages open | Browser (run on the top plan; e-invoicing needs it) |
| SET-12 | User without accounting permission opens a page by URL | Not allowed | Browser |
| SET-13 | Accountant role: post a journal, cannot change setup | Posts; can also change setup today (see Q-4); cannot manage users | Browser |
| SET-14 | Two companies: one never sees the other's accounts | Isolated | API |
| SET-15 | Back-dated stock entry waiting to be revalued when books are activated | Nothing charged to profit for stock that moved before the books | API |

## 2. Chart of accounts, fiscal years, dimensions

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| COA-01 | Add a ledger under a group | Takes the group's root type | API |
| COA-02 | Add a group, then a ledger inside it | Tree shows both | Browser (server calls) |
| COA-03 | Duplicate code | Refused with a clear message | API |
| COA-04 | Rename an account | Old vouchers show the new name | Browser |
| COA-05 | Deactivate an account with a balance | Takes no new entries, balance stays (see Q-2) | Browser |
| COA-06 | Merge two ledgers | Balance moves, old one frozen | API |
| COA-07 | Merge a ledger into itself, a group, or another root | Refused | API, Unit |
| COA-08 | Post to a group account | Refused by the server and the database | API |
| FY-01 | Lock one month | No posting dated in it | API |
| FY-02 | Reopen that month | Posting works again | Browser |
| FY-03 | Lock every month up to a chosen one | All earlier months locked | Browser |
| FY-04 | Add the next fiscal year | 12 periods | Browser |
| FY-05 | Close a year | Profit moves to the closing account | API |
| FY-06 | Reopen a closed year | Closing voucher reversed | API |
| FY-07 | Post into a closed year | Refused | API |
| DIM-01 | Create a dimension with values | Offered on journal lines | API |
| DIM-02 | Required dimension missing on an expense line | Entry refused | API |
| DIM-03 | Delete a value already used | Refused | API |
| DIM-04 | P&L filtered by a dimension value | Only those lines | API |

## 3. Journals and the ledger

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| JV-01 | Blank new journal | No warning until the user types | Browser |
| JV-02 | Save a draft | Number given, nothing posted | API |
| JV-03 | Post a balanced entry | Appears in ledger and trial balance | API |
| JV-04 | Unbalanced entry | Post disabled, difference shown | Browser |
| JV-05 | One line only | Refused | Browser |
| JV-06 | Debit and credit on one line | Refused | Browser |
| JV-07 | Type a negative amount | Refused with a message | Browser |
| JV-08 | 0.1 + 0.2 against 0.3 | Balanced, no rounding drift | Browser |
| JV-09 | Very large amount (99,99,99,999.99) | Saved and shown exactly | Browser |
| JV-10 | Receivable line without customer | Refused | Browser |
| JV-11 | Payable line without supplier | Refused | Browser |
| JV-12 | Line needs a shop and has none | Refused, names the line | Browser |
| JV-13 | Same account on both sides | Accepted today (see Q-3) | Open |
| JV-14 | Date before books start | Refused | API |
| JV-15 | Date in a locked month | Refused | API |
| JV-16 | Amount above approval limit | Waits for another person | API |
| JV-17 | Maker picks themselves as approver | Refused | API |
| JV-18 | Reject an entry | Back to draft/rejected, nothing posted | API |
| JV-19 | Cancel a posted entry | Reversal posted, original kept | API |
| JV-20 | Edit a posted entry through the API | Refused | Browser, API |
| JV-21 | Delete a draft | Gone | Browser |
| JV-22 | Double click Post | One voucher only | Browser |
| JV-23 | Journal list: filter, search, paging | Correct rows | Browser (search; filter and paging open) |
| JV-24 | Recurring journal: run what is due | One entry per date, never twice | API |
| JV-25 | Recurring date that cannot be made (over budget, locked month) | Recorded with the reason | API |

## 4. Receivables, payables, payments

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| PAY-01 | Receive a full payment | Invoice closed, bank debited | API |
| PAY-02 | Receive part payment | Balance left open | API |
| PAY-03 | Receive more than owed | Extra kept as advance | API |
| PAY-04 | Allocate oldest first | Oldest invoice filled first | Unit, Browser |
| PAY-05 | Allocate more than the invoice | Refused | API |
| PAY-06 | Unreconcile an allocation | Invoice open again, ledger unchanged | API |
| PAY-07 | Cancel a payment with allocations | Refused until unallocated | API |
| PAY-08 | Pay a supplier bill | Creditors reduced | API |
| PAY-09 | Pay with TDS | Bank net, TDS payable | API |
| PAY-10 | Payment above approval limit | Waits for approval | API |
| PAY-11 | Payment order for several bills | One payment per supplier, CSV downloads | API |
| PAY-12 | Payment terms with instalments | Due dates correct | Unit, API |
| PAY-13 | Instalments not adding to 100% | Save disabled | Browser |
| PAY-14 | Add, edit, deactivate a payment mode | Used by new payments | Browser (add and switch off; edit open) |
| PAY-15 | Credit limit exceeded on invoice | Refused unless approver overrides | API |
| PAY-16 | Credit note and debit note | Party balance moves correctly | API |
| PAY-17 | Late fee on an overdue invoice | Charged once | API, Unit |
| PAY-18 | Email statements | Outcome recorded per customer | API |
| PAY-19 | Statement PDF download | Opens, totals match ledger | Open |
| PAY-20 | Payment request | Tracked to paid | API |
| PAY-21 | Invoice discounting: take, repay | Loan and interest vouchers right | API, Unit |
| PAY-22 | Customer subscription bills each period once | One invoice per period | API |
| PAY-23 | Aging buckets custom (30,60,90) | Columns follow | API, Unit |
| PAY-24 | Party ledger and balances agree with aging | Same totals | Browser |

## 5. Banking

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| BNK-01 | Add a bank account with a new ledger | Ledger created | API |
| BNK-02 | Add two accounts on one ledger | Refused | API |
| BNK-03 | Bad IFSC | Clear message | Browser |
| BNK-04 | Import CSV statement | Lines shown, totals match | API, Browser |
| BNK-05 | Import XLSX statement | Same | Open |
| BNK-06 | Import the same file twice | No duplicate lines | API |
| BNK-07 | Unreadable file or wrong columns | Explains, imports nothing | Unit, Browser |
| BNK-08 | Undo an import | Lines removed unless matched | API |
| BNK-09 | Match automatically | Same amount and reference matched | API, clicked |
| BNK-10 | Match by hand, then unmatch | Restores | API |
| BNK-11 | Record a bank-only charge | Journal made and matched | API |
| BNK-12 | Rule: create, order, apply | First matching rule wins | API, Unit |
| BNK-13 | Clearance summary | Uncleared postings listed | API |
| BNK-14 | Cheque layout: add, test print | PDF opens | API, Unit |
| BNK-15 | Amount in words (lakh, crore, paise) | Correct | Unit |
| BNK-16 | Guarantee: record, release, invoke, cancel | Status and dates right | API |
| BNK-17 | Guarantee expiry before issue | Refused | Unit, Browser |

## 6. Assets, budgets, currencies, deferred, shares

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| AST-01 | Add the usual categories | Accounts mapped | Browser |
| AST-02 | Asset from a supplier bill, depreciate | Monthly vouchers right | API |
| AST-03 | Older asset by written-down value | Continues correctly | API |
| AST-04 | Post depreciation twice for a month | Once only | API |
| AST-05 | Sell and scrap an asset | Gain or loss posted | API, Unit |
| AST-06 | Income Tax depreciation, under 180 days | Half rate | Unit |
| BUD-01 | Budget warn, stop, ignore | As set | API |
| BUD-02 | Monthly distribution not 100% | Refused | API |
| BUD-03 | Variance report and CSV | Matches ledger | API |
| FX-01 | Enter a rate, stale rate refused | As set | API |
| FX-02 | Paste several rates with a bad row | Shows the bad row, saves none | Browser |
| FX-03 | Foreign invoice and receipt at a new rate | Exchange gain or loss posted | API |
| FX-04 | Revalue open balances and reverse | Vouchers right | API |
| DEF-01 | Invoice line with a service period | Revenue spread by days | API, Unit |
| DEF-02 | Recognise what is due twice | Once only | API |
| SH-01 | Issue, transfer, buy back shares | Holdings right | API, Unit |
| SH-02 | Transfer more than held | Refused | API |

## 7. Reports (numbers must agree)

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| REP-01 | Trial balance debits = credits | Always | API |
| REP-02 | Balance sheet assets = liabilities + equity | Always | API |
| REP-03 | P&L profit = balance sheet unclosed profit | Same figure | API |
| REP-04 | Cash flow closing = cash and bank balances | Same | API |
| REP-05 | General ledger running balance = trial balance closing | Same | Browser |
| REP-06 | Home profit card equals the P&L to the paisa; customers owe equals the aging total | Same figures | Browser |
| REP-07 | From date after To date (trial balance, P&L, general ledger) | Clear message, no crash | Browser (trial balance, P&L) |
| REP-08 | Empty company | Zero states, no errors | Open |
| REP-09 | Monthly columns add up to the whole range | Same total | API |
| REP-10 | Indian digit grouping everywhere | 1,54,925 style | Browser (trial balance) |
| REP-11 | Every CSV download | Opens, matches screen | Browser (bank clearance only), API (part) |
| REP-12 | Custom statement whose formulas go round in a circle | Refused | API |
| REP-13 | Financial ratios with zero equity | Shows a dash with the reason | Unit |
| REP-14 | Group reports with no group | Explains how to make a group (one request still answers 404) | Browser |
| REP-15 | Group reports with two companies | Inter-company amounts removed | API |
| REP-16 | Ledger health after normal work | All green | API |

## 8. GST and TDS (Compliance pages fed by Accounting)

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| GST-01 | Intra-state sale | CGST + SGST halves exact | API, Unit |
| GST-02 | Inter-state sale | IGST only | API |
| GST-03 | Cess | Separate line and account | API |
| GST-04 | Reverse charge bill | RCM accounts posted | API |
| GST-05 | GSTR-1, GSTR-3B, registers agree with ledger | Same totals | API |
| GST-06 | GSTR-2B import and match | Matched/unmatched right | API |
| TDS-01 | Single and yearly thresholds | TDS starts at the right bill | Unit, API |
| TDS-02 | Lower deduction certificate | Lower rate until its limit | API |
| TDS-03 | Challan and Form 26Q | Totals match | API |

## 9. Screen quality (run on every page)

| ID | Case | Expected | Cover |
|----|------|----------|-------|
| UI-01 | Dropdowns use the app's styled control, the sales and purchase pages in Accounting's menus included | No plain browser dropdowns | Browser (every page and opened form) |
| UI-02 | Long lists (accounts, customers, suppliers) are searchable, past the first 100 too | Type to filter | Web (search); past 100 not tested |
| UI-03 | Dropdown with keyboard only | Arrows, Enter, Escape work | Open (PR 2 and 3) |
| UI-04 | Dropdown near the bottom of the screen or in a scrolling table | Not cut off | Open (PR 2 and 3) |
| UI-05 | Every field has a visible label or accessible name | Yes | Browser |
| UI-06 | Empty, loading and error states | All three present | Open |
| UI-07 | Save buttons disabled while saving | No double submit | Browser (journal Post only) |
| UI-08 | Destructive actions ask first | Confirm dialog | Browser (deleting a draft only) |
| UI-09 | 1920, 1366, tablet (768) and phone (375) width | No sideways scroll, no control cut off | Browser |
| UI-11 | The Ask AI button over a form's bottom bar | Does not cover "Create Invoice" | Browser |
| UI-10 | Desktop app (Tauri) opens the same pages | Same behaviour | Open |
