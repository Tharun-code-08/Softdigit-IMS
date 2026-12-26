-- HR: the professional tax and the welfare fund of a payslip of the new payroll. professional_tax is for the half-year of the salary
-- month, professional_tax_before for the one before it. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no run with such amounts has left the draft:
--   ALTER TABLE payslip_statutory DROP COLUMN professional_tax, DROP COLUMN professional_tax_before, DROP COLUMN welfare_employee, DROP COLUMN welfare_employer;

ALTER TABLE "payslip_statutory" ADD COLUMN IF NOT EXISTS "professional_tax" DECIMAL(8,2) NOT NULL DEFAULT 0;
ALTER TABLE "payslip_statutory" ADD COLUMN IF NOT EXISTS "professional_tax_before" DECIMAL(8,2) NOT NULL DEFAULT 0;
ALTER TABLE "payslip_statutory" ADD COLUMN IF NOT EXISTS "welfare_employee" DECIMAL(8,2) NOT NULL DEFAULT 0;
ALTER TABLE "payslip_statutory" ADD COLUMN IF NOT EXISTS "welfare_employer" DECIMAL(8,2) NOT NULL DEFAULT 0;
ALTER TABLE "payslip_statutory" DROP CONSTRAINT IF EXISTS "payslip_statutory_taxes_check";
ALTER TABLE "payslip_statutory" ADD CONSTRAINT "payslip_statutory_taxes_check" CHECK ("professional_tax" >= 0 AND "professional_tax_before" >= 0 AND "welfare_employee" >= 0 AND "welfare_employer" >= 0);
