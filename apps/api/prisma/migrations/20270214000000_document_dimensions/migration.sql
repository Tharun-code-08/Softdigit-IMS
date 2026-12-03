-- Accounting dimensions on documents (accounting roadmap 2, slice 10.1b): invoices, credit notes and supplier bills
-- (and each bill line) carry { dimensionId: valueId }, which their vouchers put on their income and expense lines. A
-- deferred schedule keeps its document's, so each month's recognition carries them too. Additive: existing rows get {}.
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "deferred_schedules" ADD COLUMN IF NOT EXISTS "dimensions" JSONB NOT NULL DEFAULT '{}';
