-- Accounting roadmap slice 3.3a: supplier bills as suppliers send them.
--  * The supplier's own invoice number and date; one supplier invoice number is
--    recorded once per supplier (supplier_invoice_key, cleared when a bill is
--    voided, so a voided bill's number can be entered again).
--  * Bills without a goods receipt (services, expenses, assets): lines with a
--    description, the account they are charged to, and input GST.
--  * A bill from a goods receipt may carry the supplier's own prices; the
--    difference from the receipt is the bill's variance (posted to Purchase
--    Price Variance), allowed up to accounting_settings.over_billing_percent above.

ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "supplier_invoice_number" TEXT;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "supplier_invoice_date" DATE;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "supplier_invoice_key" TEXT;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "taxable_value" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "total_cgst" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "total_sgst" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "total_igst" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "variance_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_bill_header_supplier_invoice_key_key" ON "supplier_bill_header"("supplier_invoice_key");


ALTER TABLE "supplier_bill_items" ALTER COLUMN "product_id" DROP NOT NULL;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "line_no" INTEGER;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "account_id" UUID;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "hsn_code" TEXT;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "taxable_value" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "cgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "sgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "igst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
-- Existing bills (all from goods receipts) carry no GST: their taxable value is their total. Both tables
-- force row-level security, so the backfill lifts it for its own statements and restores the setting after.
DO $$
DECLARE
  previous text := current_setting('app.allow_unscoped_access', true);
BEGIN
  PERFORM set_config('app.allow_unscoped_access', 'true', true);
  UPDATE "supplier_bill_header" SET "taxable_value" = "total_value" WHERE "taxable_value" = 0 AND "total_value" <> 0;
  UPDATE "supplier_bill_items" SET "taxable_value" = "line_value" WHERE "taxable_value" = 0 AND "line_value" <> 0;
  PERFORM set_config('app.allow_unscoped_access', coalesce(previous, ''), true);
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_bill_items_account_id_fkey') THEN
    ALTER TABLE "supplier_bill_items" ADD CONSTRAINT "supplier_bill_items_account_id_fkey"
      FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
END $$;

-- A bill from a goods receipt may come to at most this % more than the receipt.
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "over_billing_percent" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- The bill's voucher is built from these too, so they freeze once it is posted (see 20261114220000_posted_document_guards).
DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,variance_amount}');
DROP TRIGGER IF EXISTS supplier_bill_items_posted_guard ON supplier_bill_items;
CREATE TRIGGER supplier_bill_items_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{bill_header_id,account_id,taxable_value,cgst_amount,sgst_amount,igst_amount,line_value}', 'bill_header_id');
