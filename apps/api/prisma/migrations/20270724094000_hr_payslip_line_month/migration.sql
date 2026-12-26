-- HR: the earlier month that a line of a payslip settles: arrears, and the PF and ESI on them. Empty on every line that is there.
-- Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no line has the source ARREARS:
--   ALTER TABLE payslip_lines DROP COLUMN month;

ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "month" DATE;
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_month_check";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_month_check" CHECK (
  ("month" IS NOT NULL) = ("source" IS NOT DISTINCT FROM 'ARREARS') AND ("month" IS NULL OR EXTRACT(DAY FROM "month") = 1)
);
