-- HR: somebody is left out of the run of a month once, and 0 unpaid days can be typed, which says that the whole month was worked. That
-- leaving out has neither an amount nor a number says 20270724123000_hr_pay_input_kinds. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema, once the rows are gone that 20270724090000_hr_owed_kinds names. To undo it as
-- well: DROP INDEX hr_pay_inputs_one_left_out_key; and make the check hr_pay_inputs_number_check again as 20270724040000_hr_pay_inputs has it.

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
