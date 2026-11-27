-- MRP pricing: a document's line prices include GST. Existing documents keep exclusive prices.
-- IF NOT EXISTS: databases that took this change under its earlier name already have the columns.
ALTER TABLE "sales_order_header" ADD COLUMN IF NOT EXISTS "prices_include_tax" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "prices_include_tax" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "prices_include_tax" BOOLEAN NOT NULL DEFAULT false;
