-- Accounting roadmap slice 2.4b: invoices get their own lines, with GST and
-- totals worked out by the server, and the header carries the GST split.
-- Additive: invoices made with just a total keep working (no lines), and old
-- code ignores the new columns.

ALTER TABLE "invoice_header"
  ADD COLUMN IF NOT EXISTS "total_cgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_sgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_igst" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Invoices raised from a sales order (POS sales included) take that order's split.
UPDATE "invoice_header" i
SET "total_cgst" = so."total_cgst", "total_sgst" = so."total_sgst", "total_igst" = so."total_igst"
FROM "sales_order_header" so
WHERE i."sales_order_id" = so."id"
  AND i."total_cgst" = 0 AND i."total_sgst" = 0 AND i."total_igst" = 0;

CREATE TABLE IF NOT EXISTS "invoice_items" (
  "id"              UUID          NOT NULL DEFAULT gen_random_uuid(),
  "invoice_id"      UUID          NOT NULL,
  "line_no"         INTEGER       NOT NULL,
  "product_id"      UUID,
  "description"     TEXT          NOT NULL,
  "hsn_code"        TEXT,
  "quantity"        DECIMAL(12,3) NOT NULL,
  "uom"             TEXT          NOT NULL,
  "unit_price"      DECIMAL(12,2) NOT NULL,
  "discount_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "gst_rate"        DECIMAL(7,4)  NOT NULL DEFAULT 0,
  "taxable_value"   DECIMAL(14,2) NOT NULL,
  "cgst_amount"     DECIMAL(14,2) NOT NULL DEFAULT 0,
  "sgst_amount"     DECIMAL(14,2) NOT NULL DEFAULT 0,
  "igst_amount"     DECIMAL(14,2) NOT NULL DEFAULT 0,
  "line_value"      DECIMAL(14,2) NOT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice_header"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "invoice_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "invoice_items_invoice_id_idx" ON "invoice_items"("invoice_id");

-- Tenant isolation: a line is visible or writable only when its invoice is (same
-- fail-closed child-row form as 20261108150000_rls_child_tables).
DO $$
DECLARE
  cond text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR EXISTS (SELECT 1 FROM invoice_header p WHERE p.id = invoice_items.invoice_id))';
BEGIN
  ALTER TABLE invoice_items ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_invoice_items_company ON invoice_items;
  EXECUTE format('CREATE POLICY rls_invoice_items_company ON invoice_items USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE invoice_items FORCE ROW LEVEL SECURITY;
END $$;
