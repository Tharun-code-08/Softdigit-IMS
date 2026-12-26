-- HR: which payslip holds the pay of a month, once its run is past the draft: one for each person and month. A run can have several
-- payslips of a person, each for a month of its own. Idempotent.
--
-- Rollback: the server before this one does not write the column. While it runs, send no run of the new payroll for review or back. When
-- coming back to this server, run the UPDATE of this migration again before anybody calculates, or everybody in such a run would be
-- paid once more. To undo the schema, only while no run has two payslips of one person, the old key first:
--   CREATE UNIQUE INDEX payslips_run_id_employee_id_key ON payslips(run_id, employee_id);
--   DROP INDEX payslips_one_holder_key; ALTER TABLE payslips DROP COLUMN holds_month;

ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "holds_month" DATE;
-- Payslips have forced row-level security: reach those of every company for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "payslips" p SET "holds_month" = make_date(p."for_year", p."for_month", 1)
FROM "payroll_runs" r
WHERE r."id" = p."run_id" AND r."method" = 'FULL' AND r."type" = 'MONTHLY' AND r."status" <> 'DRAFT' AND p."holds_month" IS NULL
  AND EXISTS (SELECT 1 FROM "payslip_lines" l WHERE l."payslip_id" = p."id" AND l."source" = 'PAY');
SELECT set_config('app.allow_unscoped_access', '', false);
ALTER TABLE "payslips" DROP CONSTRAINT IF EXISTS "payslips_holds_month_check";
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_holds_month_check" CHECK ("holds_month" IS NULL OR "holds_month" = make_date("for_year", "for_month", 1));
CREATE UNIQUE INDEX IF NOT EXISTS "payslips_one_holder_key" ON "payslips"("employee_id", "holds_month") WHERE "holds_month" IS NOT NULL;
DROP INDEX IF EXISTS "payslips_run_id_employee_id_key";
