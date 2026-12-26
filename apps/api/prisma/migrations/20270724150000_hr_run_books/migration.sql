-- HR: which entry in the books stands for a run of the new payroll. booked_on: the day of the entry that stands now; empty without one.
-- admin_shop_id: the default shop at the approval, where the admin charge counts. This migration and the next ones change one table
-- each, so that none holds two busy tables. They write no rows and are idempotent.
--
-- Rollback: the server before this one runs on this schema. It neither makes nor reverses an entry, so never go back below this one
-- while one of these is above 0:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   SELECT count(*) FROM payroll_runs WHERE booked_on IS NOT NULL;
--   SELECT count(*) FROM hr_payments WHERE books_account_id IS NOT NULL;
--   SELECT count(*) FROM hr_owed WHERE books_account_id IS NOT NULL;
-- Before that the columns can stay. To undo the schema: DROP the columns and the two checks of these migrations. Accounts that a start
-- has made stay.

ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "booked_on" DATE, ADD COLUMN IF NOT EXISTS "admin_shop_id" UUID;
ALTER TABLE "payroll_runs" DROP CONSTRAINT IF EXISTS "payroll_runs_booked_check";
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_booked_check" CHECK ("booked_on" IS NULL OR ("method" = 'FULL' AND "status" IN ('APPROVED', 'PAID')));
CREATE INDEX IF NOT EXISTS "payroll_runs_admin_shop_id_idx" ON "payroll_runs"("admin_shop_id");
-- NO ACTION: a shop that an entry stands on stays.
DO $$ BEGIN
  ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_admin_shop_id_fkey" FOREIGN KEY ("admin_shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
