-- HR: a fingerprint of what a payslip of the new payroll was calculated from. Empty on those of the payroll of before. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no run has the method FULL:
--   ALTER TABLE payslips DROP COLUMN calc_hash;

ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "calc_hash" CHAR(64);
