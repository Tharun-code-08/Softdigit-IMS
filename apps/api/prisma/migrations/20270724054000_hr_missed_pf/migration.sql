-- HR: PF that was missed in an earlier month can be typed for a month, with who pays the share of the employee. An income tax and a
-- court order are amounts. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema, once the rows are gone that 20270724050000_hr_statutory_kinds names. To
-- undo it as well:
--   ALTER TABLE hr_pay_inputs DROP COLUMN missed_month, DROP COLUMN paid_by, DROP COLUMN consent;
--   DROP TYPE "HrPfMissedPayer";
-- and make the check hr_pay_inputs_value_check again as 20270724040000_hr_pay_inputs has it.

DO $$ BEGIN CREATE TYPE "HrPfMissedPayer" AS ENUM ('COMPANY', 'EMPLOYEE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- consent: the reference of the inspector's consent, without which the employee does not pay.
ALTER TABLE "hr_pay_inputs" ADD COLUMN IF NOT EXISTS "missed_month" DATE;
ALTER TABLE "hr_pay_inputs" ADD COLUMN IF NOT EXISTS "paid_by" "HrPfMissedPayer";
ALTER TABLE "hr_pay_inputs" ADD COLUMN IF NOT EXISTS "consent" VARCHAR(200);
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_value_check";
-- COALESCE, because a check that gives NULL lets the row in.
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_value_check" CHECK (
    CASE WHEN "kind" IN ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER') THEN COALESCE("amount", 0) > 0 AND "number" IS NULL
        WHEN "kind" = 'PF_MISSED' THEN "amount" IS NULL AND "number" IS NULL
        ELSE "amount" IS NULL AND "number" IS NOT NULL
    END
);
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_missed_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_missed_check" CHECK (
    ("kind" = 'PF_MISSED') = ("missed_month" IS NOT NULL) AND ("missed_month" IS NULL) = ("paid_by" IS NULL) AND ("paid_by" IS NOT DISTINCT FROM 'EMPLOYEE') = ("consent" IS NOT NULL)
);
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_missed_month_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_missed_month_check" CHECK (EXTRACT(DAY FROM "missed_month") = 1 AND "missed_month" < "month");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_one_missed_key" ON "hr_pay_inputs"("employee_id", "month", "missed_month")
    WHERE "taken_out_at" IS NULL AND "missed_month" IS NOT NULL;
