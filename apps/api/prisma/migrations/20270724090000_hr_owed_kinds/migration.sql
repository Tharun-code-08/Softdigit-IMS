-- HR: lines of a payslip that settle an earlier month or take an advance, and leaving somebody out of the run of a month. Alone in
-- its migration, because a new enum value cannot be used in the transaction that adds it. This, the four that follow and
-- 20270724123000_hr_pay_input_kinds belong together.
--
-- Rollback: the server before this one runs on this schema while no run has the new kinds. Before going back send no run for review,
-- and run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM payslips p USING payroll_runs r WHERE r.id = p.run_id AND r.method = 'FULL' AND r.status = 'DRAFT';
--   DELETE FROM hr_pay_inputs WHERE kind = 'LEAVE_OUT' OR (kind = 'UNPAID_DAYS' AND number = 0);
-- in this order: a line of a payslip keeps the input that it came from. The older server cannot read a row with LEAVE_OUT, also when it
-- was taken out, and calculates the drafts again. Never go below this server once a finished run has two payslips of one person or a
-- line with the source ARREARS, or once an advance was given: the older one would neither take it nor show it. Postgres cannot drop an
-- enum value, so the values stay.
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'ARREARS';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'ADVANCE';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'OVERPAID';
ALTER TYPE "PayslipLineSource" ADD VALUE IF NOT EXISTS 'ARREARS';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'LEAVE_OUT';
