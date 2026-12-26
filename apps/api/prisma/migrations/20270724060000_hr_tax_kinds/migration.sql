-- HR: professional tax and the welfare fund on a payslip of the new payroll. Alone in its migration, because a new enum value cannot
-- be used in the transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay. But the server before this one cannot read a row that has one,
-- so before going back run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM payslip_lines WHERE kind IN ('PROFESSIONAL_TAX', 'WELFARE_FUND');
-- That is only for drafts: the older server shows them as out of date and calculates them again. Never go below this server once
-- a run with such lines has left the draft.
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'PROFESSIONAL_TAX';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'WELFARE_FUND';
