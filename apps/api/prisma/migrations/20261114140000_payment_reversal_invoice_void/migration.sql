-- Reversals and voids keep the document instead of deleting it (accounting
-- roadmap slice 0.5). A ledger needs a reversing entry for every cancelled
-- document, so the original must still exist.
--
-- Additive and nullable: old code never reads these columns.
-- Rollback note: old code does not know a reversed supplier payment is dead,
-- so after a code rollback reversed rows would count again in statements and
-- dashboards. The documented rollback removes them:
--   DELETE FROM supplier_payments WHERE reversed_at IS NOT NULL;

ALTER TABLE "supplier_payments" ADD COLUMN IF NOT EXISTS "reversed_at" TIMESTAMPTZ(6);
ALTER TABLE "supplier_payments" ADD COLUMN IF NOT EXISTS "reversed_by" UUID;
ALTER TABLE "supplier_payments" ADD COLUMN IF NOT EXISTS "reversal_reason" TEXT;

ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "voided_at" TIMESTAMPTZ(6);
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "voided_by" UUID;
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "void_reason" TEXT;
