-- HR: a salary that is held has neither an amount nor a number, and is held once for a person and month. Apart from the payments, because
-- whoever types an input holds the employee first, and a migration that holds both could wait for them, and they for it. Writes no
-- rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema, once the rows are gone that 20270724120000_hr_hold_kind names. To undo it as
-- well: DROP INDEX hr_pay_inputs_one_hold_key; and make the check hr_pay_inputs_value_check again as 20270724054000_hr_missed_pf has it.

ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_value_check";
-- COALESCE, because a check that gives NULL lets the row in. The kind is compared as text, because not each of these has to be a value of
-- the enum yet. One that is not named here is refused.
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_value_check" CHECK (
    CASE WHEN "kind"::text IN ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER', 'NOTICE_PAY', 'GRATUITY', 'EARLIER_PAY') THEN COALESCE("amount", 0) > 0 AND "number" IS NULL
        WHEN "kind"::text = 'PAY_BEFORE' THEN COALESCE("amount", -1) >= 0 AND "number" IS NULL
        WHEN "kind"::text IN ('PF_MISSED', 'LEAVE_OUT', 'HOLD') THEN "amount" IS NULL AND "number" IS NULL
        WHEN "kind"::text IN ('UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS', 'LEAVE_DAYS', 'DAYS_WORKED', 'EARLIER_DAYS') THEN "amount" IS NULL AND "number" IS NOT NULL
        ELSE FALSE
    END
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pay_inputs_one_hold_key" ON "hr_pay_inputs"("employee_id", "month") WHERE "taken_out_at" IS NULL AND "kind" = 'HOLD';
