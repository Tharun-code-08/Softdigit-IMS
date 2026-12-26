-- HR: which kinds of what is typed for a month have an amount, a number, or neither. The whole list stands here, after every migration that
-- makes the same check, so that it is right in whatever order they were released. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, once the rows are gone that 20270724090000_hr_owed_kinds names: make
-- the check hr_pay_inputs_value_check again as the newest migration before this one has it that is there, 20270724122000_hr_hold_input or
-- 20270724054000_hr_missed_pf.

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
