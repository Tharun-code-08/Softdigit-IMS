-- HR: how an earning of a payslip of the new payroll counted for professional tax and as taxable pay, because the marks of its part
-- can change later. Both stay empty on every line that is there. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no run with professional tax has left the draft:
--   ALTER TABLE payslip_lines DROP COLUMN counts_for_pt, DROP COLUMN taxable;

ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "counts_for_pt" BOOLEAN;
ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "taxable" BOOLEAN;
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_tax_marks_check";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_tax_marks_check" CHECK (num_nonnulls("counts_for_pt", "taxable") = 0 OR ("source" IS NOT NULL AND "type" = 'EARNING'));
