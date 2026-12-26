-- HR: somebody can be left out of the run of a month, with a reason and neither an amount nor a number, and 0 unpaid days can be typed,
-- which says that the whole month was worked. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema, once the rows are gone that 20270724090000_hr_owed_kinds names. To undo it as
-- well: DROP INDEX hr_pay_inputs_one_left_out_key; and make the check hr_pay_inputs_value_check again as 20270724054000_hr_missed_pf has
-- it, and hr_pay_inputs_number_check as 20270724040000_hr_pay_inputs has it.

ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_value_check";
-- COALESCE, because a check that gives NULL lets the row in.
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_value_check" CHECK (
    CASE WHEN "kind" IN ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER') THEN COALESCE("amount", 0) > 0 AND "number" IS NULL
        WHEN "kind" IN ('PF_MISSED', 'LEAVE_OUT') THEN "amount" IS NULL AND "number" IS NULL
        ELSE "amount" IS NULL AND "number" IS NOT NULL
    END
);
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_number_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_number_check" CHECK (
    CASE "kind"
        WHEN 'HOURS' THEN "number" BETWEEN 0 AND 744
        WHEN 'EXTRA_HOURS' THEN "number" > 0 AND "number" <= 744
        WHEN 'HOLIDAYS_WORKED' THEN "number" BETWEEN 1 AND 31 AND "number" = trunc("number")
        WHEN 'UNPAID_DAYS' THEN "number" BETWEEN 0 AND 31 AND "number" * 2 = trunc("number" * 2)
        WHEN 'FREE_DAYS' THEN "number" BETWEEN 0.5 AND 31 AND "number" * 2 = trunc("number" * 2)
        ELSE true
    END
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_one_left_out_key" ON "hr_pay_inputs"("employee_id", "month")
    WHERE "taken_out_at" IS NULL AND "kind" = 'LEAVE_OUT';
