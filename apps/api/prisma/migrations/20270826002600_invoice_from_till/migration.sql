-- Marks the bills sold at the till, so that the till can list its own. Until now only a sale made in an open shift could
-- be told from another bill. One new column, false for everything else; the till writes it from now on.
-- Older code does not know the column and keeps working: bills it makes meanwhile stay unmarked and are only missing in
-- the till's list. Rollback: ALTER TABLE "invoice_header" DROP COLUMN "from_till";

-- AlterTable
ALTER TABLE "invoice_header" ADD COLUMN     "from_till" BOOLEAN NOT NULL DEFAULT false;

-- The sales so far: made in a shift, written down as a till sale in the audit log, or with stock that left as a till
-- sale (its movements are keyed pos:<order>:<line>; they stay when a company's old audit entries are deleted).
-- These tables have forced row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE "invoice_header" i
SET "from_till" = true
WHERE i."pos_shift_id" IS NOT NULL
   OR i."id"::text IN (SELECT a."entity_id" FROM "audit_logs" a WHERE a."entity_type" = 'POS_SALE' AND a."entity_id" IS NOT NULL)
   OR i."sales_order_id"::text IN (SELECT split_part(l."idempotency_key", ':', 2) FROM "stock_ledger" l WHERE l."idempotency_key" LIKE 'pos:%');

SELECT set_config('app.allow_unscoped_access', '', false);
