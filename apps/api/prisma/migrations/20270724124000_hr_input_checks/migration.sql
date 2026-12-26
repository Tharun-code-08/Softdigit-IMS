-- HR: which kinds of something typed have an amount, which a number, and which can belong to a leaver or an extra run. After every migration
-- that makes the first check for the kinds of its own, so that none of them is ever the last one. A salary can be held for a month and for
-- each such run. Writes no rows. Idempotent.
--
-- Rollback: see 20270724100000_hr_leaver_kinds. To undo it, only while every run has the type MONTHLY:
--   ALTER TABLE hr_pay_inputs DROP CONSTRAINT hr_pay_inputs_run_check;
--   DROP INDEX hr_pay_inputs_one_hold_key;
-- and then run 20270724122000_hr_hold_input again, which makes the index and the other check as they were.

ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_value_check";
-- COALESCE, because a check that gives NULL lets the row in. The kinds are compared as text, so that each can come with a migration of its own.
-- One that is not named here is refused. PAY_BEFORE can be 0: somebody without pay in those months.
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_value_check" CHECK (
    CASE WHEN "kind"::text IN ('EARNING', 'DEDUCTION', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER', 'NOTICE_PAY', 'GRATUITY', 'EARLIER_PAY') THEN COALESCE("amount", 0) > 0 AND "number" IS NULL
        WHEN "kind"::text = 'PAY_BEFORE' THEN COALESCE("amount", -1) >= 0 AND "number" IS NULL
        WHEN "kind"::text IN ('PF_MISSED', 'LEAVE_OUT', 'HOLD') THEN "amount" IS NULL AND "number" IS NULL
        WHEN "kind"::text IN ('UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS', 'LEAVE_DAYS', 'DAYS_WORKED', 'EARLIER_DAYS') THEN "amount" IS NULL AND "number" IS NOT NULL
        ELSE FALSE
    END
);

-- The first seven are about a last pay, and those after them can be typed for a month or for a run. Everything else belongs to a month.
ALTER TABLE "hr_pay_inputs" DROP CONSTRAINT IF EXISTS "hr_pay_inputs_run_check";
ALTER TABLE "hr_pay_inputs" ADD CONSTRAINT "hr_pay_inputs_run_check" CHECK (
    CASE WHEN "kind"::text IN ('LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY', 'NOTICE_PAY', 'GRATUITY') THEN "run_id" IS NOT NULL
        ELSE "run_id" IS NULL OR "kind"::text IN ('EARNING', 'ARREARS_BY_HAND', 'INCOME_TAX', 'COURT_ORDER', 'HOLD')
    END
);

DROP INDEX IF EXISTS "hr_pay_inputs_one_hold_key";
CREATE UNIQUE INDEX "hr_pay_inputs_one_hold_key" ON "hr_pay_inputs"("employee_id", "month", "run_id") NULLS NOT DISTINCT WHERE "taken_out_at" IS NULL AND "kind" = 'HOLD';
