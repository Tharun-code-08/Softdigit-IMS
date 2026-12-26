-- HR: how an earning of a payslip of the new payroll counted for PF and ESI, because the group of its part can change later, and
-- what somebody owed that a deduction takes. Both stay empty on every line that is there. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it:
--   ALTER TABLE payslip_lines DROP COLUMN wage_group, DROP COLUMN owed_id;

ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "wage_group" "SalaryWageGroup";
ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "owed_id" UUID;
-- One way only: an earning of a draft from before has no group, and a line can lose what it was taken for.
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_wage_group_check";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_wage_group_check" CHECK ("wage_group" IS NULL OR ("source" IS NOT NULL AND "type" = 'EARNING'));
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_owed_check";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_owed_check" CHECK ("owed_id" IS NULL OR "source" IS NOT DISTINCT FROM 'OWED');
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_owed_id_fkey";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_owed_id_fkey" FOREIGN KEY ("owed_id") REFERENCES "hr_owed"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "payslip_lines_owed_id_idx" ON "payslip_lines"("owed_id");
