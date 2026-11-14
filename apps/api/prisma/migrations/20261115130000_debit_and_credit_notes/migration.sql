-- Accounting roadmap slice 3.3b: debit notes and credit notes with lines.
--  * A debit note is an invoice (kind DEBIT_NOTE) for a further charge on an
--    earlier invoice (against_invoice_id): it posts and is paid like an invoice.
--  * A credit note may now stand on its own (a price adjustment or discount after
--    the sale, no goods returned) with its own lines and GST, and say why.

CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'DEBIT_NOTE');

ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "kind" "InvoiceKind" NOT NULL DEFAULT 'INVOICE';
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "against_invoice_id" UUID;
CREATE INDEX IF NOT EXISTS "invoice_header_against_invoice_id_idx" ON "invoice_header"("against_invoice_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_header_against_invoice_id_fkey') THEN
    ALTER TABLE "invoice_header" ADD CONSTRAINT "invoice_header_against_invoice_id_fkey"
      FOREIGN KEY ("against_invoice_id") REFERENCES "invoice_header"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "reason" TEXT;

CREATE TABLE IF NOT EXISTS "credit_note_items" (
  "id"             UUID          NOT NULL DEFAULT gen_random_uuid(),
  "credit_note_id" UUID          NOT NULL,
  "line_no"        INTEGER       NOT NULL,
  "product_id"     UUID,
  "description"    TEXT          NOT NULL,
  "hsn_code"       TEXT,
  "quantity"       DECIMAL(12,3) NOT NULL,
  "uom"            TEXT          NOT NULL DEFAULT 'NOS',
  "unit_price"     DECIMAL(14,2) NOT NULL,
  "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "gst_rate"       DECIMAL(5,2)  NOT NULL DEFAULT 0,
  "taxable_value"  DECIMAL(14,2) NOT NULL,
  "cgst_amount"    DECIMAL(14,2) NOT NULL DEFAULT 0,
  "sgst_amount"    DECIMAL(14,2) NOT NULL DEFAULT 0,
  "igst_amount"    DECIMAL(14,2) NOT NULL DEFAULT 0,
  "line_value"     DECIMAL(14,2) NOT NULL,
  CONSTRAINT "credit_note_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "credit_note_items_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "credit_note_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "credit_note_items_credit_note_id_line_no_key" ON "credit_note_items"("credit_note_id", "line_no");

-- Lines follow their credit note's visibility (as invoice_items follow their invoice).
DO $$
DECLARE
  cond text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR EXISTS (SELECT 1 FROM credit_notes p WHERE p.id = credit_note_items.credit_note_id))';
BEGIN
  ALTER TABLE credit_note_items ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_credit_note_items_company ON credit_note_items;
  EXECUTE format('CREATE POLICY rls_credit_note_items_company ON credit_note_items USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE credit_note_items FORCE ROW LEVEL SECURITY;
END $$;

-- Posted lines keep what the credit note's voucher was built from (see 20261114220000_posted_document_guards).
DROP TRIGGER IF EXISTS credit_note_items_posted_guard ON credit_note_items;
CREATE TRIGGER credit_note_items_posted_guard BEFORE UPDATE OR DELETE ON credit_note_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{credit_note_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,line_value}', 'credit_note_id');
-- A posted debit note keeps its link to the invoice it charges on.
DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst,kind,against_invoice_id}');
