-- HR: a payslip says which month it is for. Alone, and not with the changes of payroll_runs before it: those lock the runs, and
-- whoever types a line of a payslip reads the payslip first and then its run. In one migration the two could wait for each
-- other, and one of them would be ended. This one locks the payslips and only reads the runs. Idempotent.
--
-- Rollback: the release before this one runs on this schema, because the trigger fills what it does not know. To undo the
-- schema as well, before that of 20270724000000_hr_pay_setup:
--   DROP TRIGGER trg_payslips_months ON payslips; DROP FUNCTION payslip_months_from_run();
--   ALTER TABLE payslips DROP COLUMN for_year, DROP COLUMN for_month;

-- A payslip that exists belongs to the month of its run. Payslips have forced row-level security: reach those of every company for this change only.
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "for_year" INTEGER;
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "for_month" INTEGER;
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "payslips" p SET "for_year" = r."period_year", "for_month" = r."period_month"
FROM "payroll_runs" r
WHERE r."id" = p."run_id" AND (p."for_year" IS NULL OR p."for_month" IS NULL);
SELECT set_config('app.allow_unscoped_access', '', false);
ALTER TABLE "payslips" ALTER COLUMN "for_year" SET NOT NULL;
ALTER TABLE "payslips" ALTER COLUMN "for_month" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "payslips_run_id_employee_id_for_year_for_month_key" ON "payslips"("run_id", "employee_id", "for_year", "for_month");

-- A server from before these columns leaves the months of a payslip empty: they are those of its run.
CREATE OR REPLACE FUNCTION payslip_months_from_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.for_year IS NULL OR NEW.for_month IS NULL THEN
    SELECT r.period_year, r.period_month INTO NEW.for_year, NEW.for_month FROM payroll_runs r WHERE r.id = NEW.run_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_payslips_months ON "payslips";
CREATE TRIGGER trg_payslips_months BEFORE INSERT ON "payslips" FOR EACH ROW EXECUTE FUNCTION payslip_months_from_run();
