-- Walk-in buyers on invoices and one-time suppliers on purchase orders. Additive only: nullable columns.
-- An invoice to the plant's walk-in customer keeps the buyer's name and mobile number; a purchase order to the
-- company's "One Time Supplier" record keeps the seller's name, mobile number and email.

ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "walk_in_name" VARCHAR(120);
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "walk_in_phone" VARCHAR(20);

ALTER TABLE "purchase_order_header" ADD COLUMN IF NOT EXISTS "one_time_supplier_name" VARCHAR(120);
ALTER TABLE "purchase_order_header" ADD COLUMN IF NOT EXISTS "one_time_supplier_phone" VARCHAR(20);
ALTER TABLE "purchase_order_header" ADD COLUMN IF NOT EXISTS "one_time_supplier_email" VARCHAR(254);
