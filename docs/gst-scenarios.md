# GST scenarios: supported, tested, and excluded

For review and sign-off by a qualified GST practitioner before launch (RET-04, #208).
It states what SoftDigit IMS computes today, where each rule lives, and the
automated test that proves it. Items under **Not supported** must be handled
outside the product, or built, before a tenant relies on them.

## How GST is computed

| Rule | Behaviour | Code | Test |
|---|---|---|---|
| Rates | Only the GST slabs 0, 5, 12, 18 and 28%. CGST and SGST each 0 to 14%, IGST 0 to 28%; anything else is refused. | `common/utils/sales-order-gst.ts` (`validateGstSlab`, `validateIgstSlab`) | `sales-order-gst.spec.ts` |
| Taxable value | Quantity × unit price, minus the line discount. Prices are **exclusive** of GST. | `computeSalesOrderLineTotals` | `sales-order-gst.spec.ts` |
| Rounding | The line's combined GST is rounded once to the paisa; CGST is rounded from the taxable value and SGST is the rest, so CGST + SGST always equals the line tax. | same | `customer-return-validation.spec.ts` (3 × 33.33 at 5%), `ret04-gst-summary.e2e-spec.ts` (3 × 33.33 at 18% = 18.00) |
| Place of supply | From the first two digits (state code) of the store's and the customer's GSTINs: same state → CGST + SGST, different states → IGST. | `common/utils/gst-supply-type.ts` | `gst-supply-type.spec.ts`, `ret04-gst-summary.e2e-spec.ts` (TN → TN, TN → MH) |
| Product rate | A product's GST rate is applied at POS and split by place of supply. | `pos.service.ts`, `productGstRateToLinePercents` | `ret01-retail-lifecycle.e2e-spec.ts` (12%, CGST = SGST) |
| GSTIN | 15 characters, a valid state code, the PAN pattern and the GSTN check character. | `common/utils/gstin.ts` | `gstin.spec.ts` (published samples) |
| Credit notes | A customer return against an invoice reverses GST at that invoice line's rates and place of supply; the credit note records taxable value, CGST, SGST and IGST, and its amount includes GST. The return price is capped at the post-discount price. | `returns.service.ts` | `customer-return-validation.spec.ts`, `ret01` (400 + 24 + 24), `ret04` (IGST reversal) |
| GST summary | `GET /reports/gst-summary?from&to&shop_id`: outward supplies by rate, HSN and B2B/B2C, GST reversed by credit notes, and the net. It lists invoices whose header tax differs from their lines, invoices with no lines, and customer tax IDs that aren't valid GSTINs (reported as B2C). | `reports/gst-summary.service.ts` | `ret04-gst-summary.e2e-spec.ts` (reconciles to invoices and credit notes to the paisa) |

## Not supported (exclusions)

| Scenario | Today | Impact |
|---|---|---|
| Tax-inclusive (MRP) pricing | Prices are always exclusive; GST is added on top. | A retailer pricing at MRP must enter the pre-tax price, or POS totals will be above MRP. |
| Place of supply for unregistered buyers in another state | With no customer GSTIN the sale is intra-state (CGST + SGST), even if the buyer is elsewhere. | Inter-state B2C supplies are taxed as intra-state. |
| Invoice cancellation or amendment | No API cancels or amends an invoice. A `VOID` status exists and is excluded from the summary, but nothing sets it today; there's no amendment document and no e-invoice (IRN) cancellation. | Corrections need a credit note (via a return), or handling outside the product. |
| Debit notes | Not produced. | Upward price revisions after invoicing aren't captured. |
| Returns without an invoice | Credited without GST. | A GST credit note needs the original invoice; returns should name it. |
| Purchase-side GST (input tax credit) | Supplier bills aren't summarised for GST. | GSTR-2B reconciliation is out of scope. |
| E-invoicing (IRN, QR), GSTR file formats | Not generated. The summary is a basis for preparing GSTR-1/3B, not a filing. | Filing is done in the GST portal or a GSP tool. |
| Reverse charge, composition scheme, SEZ/export (zero-rated), cess | Not modelled. | Tenants under these need separate handling. |
| Manual invoices with no sales order | Have header totals only; listed under `invoicesWithoutLines` and not in rate/HSN totals. | Use sales orders or POS for GST-reportable sales. |

## Sign-off

| | Name | Date | Notes |
|---|---|---|---|
| GST practitioner | | | |
| Product owner | | | |
