-- HR: two kinds of notification for the Owner, for changed bank details and changed pay. Alone in its migration, because
-- a new enum value cannot be used in the transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay; older code never writes them. But it cannot read a row
-- that has one, so right after the older code is back, run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM "notifications" WHERE "type" IN ('HR_BANK_CHANGED', 'HR_PAY_CHANGED');
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'HR_BANK_CHANGED';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'HR_PAY_CHANGED';
