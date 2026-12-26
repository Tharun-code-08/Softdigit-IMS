-- HR: PF, ESI, income tax, a court order and PF of an earlier month on a payslip of the new payroll, and a line that takes what an
-- earlier month left over. Alone in its migration, because a new enum value cannot be used in the transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay. But the server before this one cannot read a row that has one,
-- so before going back run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM payslip_lines WHERE kind IN ('PF', 'ESI', 'INCOME_TAX', 'COURT_ORDER', 'PF_MISSED') OR source = 'OWED';
--   DELETE FROM hr_pay_inputs WHERE kind IN ('INCOME_TAX', 'COURT_ORDER', 'PF_MISSED');
-- That is only for drafts: the older server shows them as out of date and calculates them again. Never go below this server once
-- a run with such lines has left the draft.
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'INCOME_TAX';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'COURT_ORDER';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'PF_MISSED';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'PF';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'ESI';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'INCOME_TAX';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'COURT_ORDER';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'PF_MISSED';
ALTER TYPE "PayslipLineSource" ADD VALUE IF NOT EXISTS 'OWED';
