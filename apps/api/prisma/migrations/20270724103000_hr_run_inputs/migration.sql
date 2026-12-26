-- HR: something typed for one leaver or extra run. It counts in that run and nowhere else, and goes with it. Writes no rows. Idempotent.
-- After 20270724092000_hr_pay_input_left_out, whose kind stands in the check below as well.
--
-- Rollback: see 20270724100000_hr_leaver_kinds. To undo it, only while every run has the type MONTHLY:
--   DROP INDEX hr_pay_inputs_one_run_number_key;
--   ALTER TABLE hr_pay_inputs DROP CONSTRAINT hr_pay_inputs_run_check, DROP CONSTRAINT hr_pay_inputs_run_number_check, DROP COLUMN run_id;
-- and make the check hr_pay_inputs_value_check again as 20270724092000_hr_pay_input_left_out has it.

ALTER TABLE "hr_pay_inputs" ADD COLUMN IF NOT EXISTS "run_id" UUID;
CREATE INDEX IF NOT EXISTS "hr_pay_inputs_run_id_idx" ON "hr_pay_inputs"("run_id");

ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_value_check";
-- COALESCE, because a check that gives NULL lets the row in. PAY_BEFORE can be 0: somebody without pay in those months.
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_value_check" CHECK (
    CASE WHEN "kind" IN ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER', 'NOTICE_PAY', 'GRATUITY', 'EARLIER_PAY') THEN COALESCE("amount", 0) > 0 AND "number" IS NULL
        WHEN "kind" = 'PAY_BEFORE' THEN COALESCE("amount", -1) >= 0 AND "number" IS NULL
        WHEN "kind" IN ('PF_MISSED', 'LEAVE_OUT') THEN "amount" IS NULL AND "number" IS NULL
        ELSE "amount" IS NULL AND "number" IS NOT NULL
    END
);
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_run_number_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_run_number_check" CHECK (
    CASE "kind"
        WHEN 'LEAVE_DAYS' THEN "number" BETWEEN 0 AND 365
        WHEN 'DAYS_WORKED' THEN "number" BETWEEN 0 AND 92 AND "number" * 2 = trunc("number" * 2)
        WHEN 'EARLIER_DAYS' THEN "number" BETWEEN 0.5 AND 31 AND "number" * 2 = trunc("number" * 2)
        ELSE true
    END
);
-- The first seven are about a last pay, and the four after them can be typed for a month or for a run. Everything else belongs to a month.
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_run_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_run_check" CHECK (
    CASE WHEN "kind" IN ('LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY', 'NOTICE_PAY', 'GRATUITY') THEN "run_id" IS NOT NULL
        ELSE "run_id" IS NULL OR "kind" IN ('EARNING', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER')
    END
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_one_run_number_key" ON "hr_pay_inputs"("run_id", "employee_id", "kind")
    WHERE "taken_out_at" IS NULL AND "kind" IN ('LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY');

-- Last, so that changes to runs wait as short as possible.
DO $$ BEGIN
  ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
