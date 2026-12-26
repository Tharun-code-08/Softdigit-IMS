-- HR: something typed for one leaver or extra run. It counts in that run and nowhere else, and goes with it. Which kinds can have an amount, a
-- number and a run is said by 20270724124000_hr_input_checks. Writes no rows. Idempotent.
--
-- Rollback: see 20270724100000_hr_leaver_kinds. To undo it, only while every run has the type MONTHLY, and after that migration:
--   DROP INDEX hr_pay_inputs_one_run_number_key;
--   ALTER TABLE hr_pay_inputs DROP CONSTRAINT hr_pay_inputs_run_number_check, DROP COLUMN run_id;

ALTER TABLE "hr_pay_inputs" ADD COLUMN IF NOT EXISTS "run_id" UUID;
CREATE INDEX IF NOT EXISTS "hr_pay_inputs_run_id_idx" ON "hr_pay_inputs"("run_id");

ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_run_number_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_run_number_check" CHECK (
    CASE "kind"
        WHEN 'LEAVE_DAYS' THEN "number" BETWEEN 0 AND 365
        WHEN 'DAYS_WORKED' THEN "number" BETWEEN 0 AND 92 AND "number" * 2 = trunc("number" * 2)
        WHEN 'EARLIER_DAYS' THEN "number" BETWEEN 0.5 AND 31 AND "number" * 2 = trunc("number" * 2)
        ELSE true
    END
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_one_run_number_key" ON "hr_pay_inputs"("run_id", "employee_id", "kind")
    WHERE "taken_out_at" IS NULL AND "kind" IN ('LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY');

-- Last, so that changes to runs wait as short as possible.
DO $$ BEGIN
  ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
