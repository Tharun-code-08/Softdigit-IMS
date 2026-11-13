-- RET-04 (#208): a customer return against a sale reverses GST at the sale's
-- rates, and its credit note records the taxable value and the GST it reverses.
-- Before this, return lines were quantity x price with no tax, so a credit note
-- for goods sold with GST credited the pre-tax amount and reversed no tax.
-- Existing rows keep 0 for the new columns (their amounts were stored without tax).
ALTER TABLE "customer_return_items"
  ADD COLUMN "cgst_rate" DECIMAL(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN "sgst_rate" DECIMAL(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN "igst_rate" DECIMAL(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN "taxable_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "cgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "sgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "igst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "credit_notes"
  ADD COLUMN "taxable_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "cgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "sgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "igst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
