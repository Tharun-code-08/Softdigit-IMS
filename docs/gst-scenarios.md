# GST scenarios: supported, tested, and excluded

For review and sign-off by a qualified GST practitioner before launch (RET-04, #208).
It states what SoftDigit IMS computes today, where each rule lives, and the
automated test that proves it. Items under **Not supported** must be handled
outside the product, or built, before a tenant relies on them.

## How GST is computed

| Rule | Behaviour | Code | Test |
|---|---|---|---|
| Rates | Any notified rate: 0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28 and 40%. In-state the rate is split exactly in half (0.25% is 0.125% + 0.125%); anything else is refused. A line without a rate takes its HSN code's rate (GST setup), else the product's own. | `common/utils/gst-engine.ts` (`ALLOWED_GST_RATES`), `common/utils/sales-order-gst.ts` (`validateGstSlab`, `validateIgstSlab`), `accounting/tax/item-tax.ts` | `gst-engine.spec.ts`, `sales-order-gst.spec.ts` |
| Cess | A % of the taxable value plus an amount per unit, from the HSN code's rate or given with the line's rate; part of the line's tax, posted to the cess accounts. | `computeSalesOrderLineTotals` | `sales-order-gst.spec.ts`, `accounting-purchase-gst.e2e-spec.ts` |
| Taxable value | Quantity × unit price, minus the line discount. Prices are **exclusive** of GST. | `computeSalesOrderLineTotals` | `sales-order-gst.spec.ts` |
| Rounding | The line's combined GST is rounded once to the paisa; CGST is rounded from the taxable value and SGST is the rest, so CGST + SGST always equals the line tax. | same | `customer-return-validation.spec.ts` (3 × 33.33 at 5%), `ret04-gst-summary.e2e-spec.ts` (3 × 33.33 at 18% = 18.00) |
| Place of supply | A sale is supplied to the place given on the invoice or sales order. Otherwise it goes to the customer's GSTIN state, else the state in the customer's address (where B2C goods go), else the shop's own state. POS sales are over the counter, so an unregistered buyer is supplied at the shop. The shop's state is its GSTIN's, else its GST registration's. Same state as the shop → CGST + SGST; another state or Other Territory (97) → IGST. Invoices and sales orders keep their place of supply. An invoice for an order, a debit note and a credit note follow their order's or invoice's. The invoice and sales order PDFs print it (e.g. "Tamil Nadu (33)"), and an e-way bill made from an invoice carries both states. | `common/utils/place-of-supply.ts`, `common/utils/gst-states.ts` | `place-of-supply.spec.ts`, `gst-states.spec.ts`, `invoice-lines.spec.ts`, `accounting-place-of-supply.e2e-spec.ts`, `ret04-gst-summary.e2e-spec.ts` (TN → TN, TN → MH) |
| Product rate | A product's GST rate is applied at POS and split by place of supply. | `pos.service.ts`, `productGstRateToLinePercents` | `ret01-retail-lifecycle.e2e-spec.ts` (12%, CGST = SGST) |
| GSTIN | 15 characters, a valid state code, the PAN pattern and the GSTN check character. | `common/utils/gstin.ts` | `gstin.spec.ts` (published samples) |
| Credit notes | A customer return against an invoice reverses GST at that invoice line's rates and place of supply; the credit note records taxable value, CGST, SGST and IGST, and its amount includes GST. The return price is capped at the post-discount price. | `returns.service.ts` | `customer-return-validation.spec.ts`, `ret01` (400 + 24 + 24), `ret04` (IGST reversal) |
| GST summary | `GET /reports/gst-summary?from&to&shop_id`: outward supplies by rate, HSN and B2B/B2C, GST reversed by credit notes, and the net. It lists invoices whose header tax differs from their lines, invoices with no lines, and customer tax IDs that aren't valid GSTINs (reported as B2C). | `reports/gst-summary.service.ts` | `ret04-gst-summary.e2e-spec.ts` (reconciles to invoices and credit notes to the paisa) |
| Purchase GST | A supplier bill line takes the rate given on it. Otherwise it takes its item's rate (the HSN code's, else the product's own) when the supplier has a GSTIN or the bill is reverse charge; a supplier without a GSTIN charges none. Bills from goods receipts work the GST out on the receipt's line values; where the supplier's prices differ, the difference is a purchase price variance, and over-billing is judged before GST. The split compares the shop's state with the supplier's (its GSTIN's, else its address's). | `supplier-bills/supplier-bill-lines.ts` (`billLineTax`, `buildReceiptBillLines`) | `supplier-bill-lines.spec.ts`, `accounting-purchase-gst.e2e-spec.ts` |
| Input tax credit | Input CGST, SGST, IGST and cess post to the input tax accounts (the purchase tax template's, else the defaults). A line marked as blocked credit carries its tax as cost: on its expense or asset account, or for goods already received, on Purchase Price Variance (the stock was valued at the receipt). | `billVoucherLines` | same |
| Returns to suppliers | A return is priced as the receipt's bill priced those goods: the bill line for the same receipt line (else the same product) gives the supplier's price, the GST rate and cess charged, and whether its input tax was claimed. The return is reverse charge when the bill was. Goods not yet billed are at the receipt's price with GST at the item's rate (none from a supplier without a GSTIN). The amounts are worked out again when the stock leaves (on the supplier's acknowledgement), and the return is set against the bill GST included. It posts Dr Creditors, Cr Stock In Hand at cost, and gives back the claimed input tax on the bill's tax accounts (under reverse charge, both RCM sides reverse). The difference and any blocked tax go to Purchase Price Variance. | `supplier-bills/supplier-return-lines.ts`, `returns/returns.service.ts` | `supplier-return-lines.spec.ts`, `accounting-supplier-return-gst.e2e-spec.ts` |
| Reverse charge | A bill marked reverse charge owes the supplier the value before GST. Its GST posts Dr Input RCM / Cr Output RCM (CGST, SGST and IGST; cess on the ordinary cess accounts), and the bill PDF shows it without adding it to the total. | same, `common/pdf/builders/supplier-bill.builder.ts` | same |

## Not supported (exclusions)

| Scenario | Today | Impact |
|---|---|---|
| Tax-inclusive (MRP) pricing | Prices are always exclusive; GST is added on top. | A retailer pricing at MRP must enter the pre-tax price, or POS totals will be above MRP. |
| Invoice cancellation or amendment | No API cancels or amends an invoice. A `VOID` status exists and is excluded from the summary, but nothing sets it today; there's no amendment document and no e-invoice (IRN) cancellation. | Corrections need a credit note (via a return), or handling outside the product. |
| Debit notes | Not produced. | Upward price revisions after invoicing aren't captured. |
| Returns without an invoice | Credited without GST. | A GST credit note needs the original invoice; returns should name it. |
| GSTR-2B matching of input tax | Supplier bills carry their input tax (above), but nothing matches it against GSTR-2B, and the GST summary covers outward supplies only. | Input credit is taken as booked; reconcile against GSTR-2B outside the product. |
| E-invoicing (IRN, QR), GSTR file formats | Not generated. The summary is a basis for preparing GSTR-1/3B, not a filing. | Filing is done in the GST portal or a GSP tool. |
| Composition scheme, SEZ/export (zero-rated) | Not modelled. | Tenants under these need separate handling. |
| Manual invoices with no sales order | Have header totals only; listed under `invoicesWithoutLines` and not in rate/HSN totals. | Use sales orders or POS for GST-reportable sales. |

## Sign-off

| | Name | Date | Notes |
|---|---|---|---|
| GST practitioner | | | |
| Product owner | | | |
