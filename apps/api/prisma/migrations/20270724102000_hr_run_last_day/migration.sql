-- HR: the last working day that a leaver run was made for, which stays when the record of the person changes later, and the key with which
-- the page started a run, so that the same request starts it once. Writes no rows. Idempotent.
--
-- Rollback: see 20270724100000_hr_leaver_kinds. To undo it, only while every run has the type MONTHLY:
--   DROP INDEX payroll_runs_company_id_key_key;
--   ALTER TABLE payroll_runs DROP COLUMN last_day, DROP COLUMN key;

ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "last_day" DATE;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "key" UUID;
ALTER TABLE "payroll_runs" DROP CONSTRAINT IF EXISTS "payroll_runs_last_day_check";
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_last_day_check" CHECK (("type" = 'LEAVER') = ("last_day" IS NOT NULL));
-- A monthly run has none: a month has only one.
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_runs_company_id_key_key" ON "payroll_runs"("company_id", "key");
