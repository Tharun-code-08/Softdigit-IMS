-- HR: what a line of a payslip of the new payroll is, and what it comes from. All four stay empty on a line of the payroll of
-- before, which writes its lines as it always did. Idempotent.
--
-- Rollback: the server before this one runs on this schema. It shows the runs of the new payroll, but cannot calculate them. To
-- undo it, only while no run has the method FULL:
--   ALTER TABLE payslip_lines DROP COLUMN kind, DROP COLUMN source, DROP COLUMN input_id, DROP COLUMN detail;
--   DROP TYPE "PayslipLineKind", "PayslipLineSource";

DO $$ BEGIN CREATE TYPE "PayslipLineKind" AS ENUM ('BASIC', 'DEARNESS', 'HOUSE_RENT', 'TRAVEL', 'COMMISSION', 'BONUS', 'SPECIAL', 'OTHER', 'BILL_REFUND', 'DAMAGE', 'HOUSING', 'AMENITY', 'WELFARE_LOAN', 'COOPERATIVE', 'UNION', 'EXTRA_TIME', 'HOLIDAY_WORK', 'ARREARS_BY_HAND'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "PayslipLineSource" AS ENUM ('PAY', 'INPUT', 'RULE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "kind" "PayslipLineKind";
ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "source" "PayslipLineSource";
ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "input_id" UUID;
ALTER TABLE "payslip_lines" ADD COLUMN IF NOT EXISTS "detail" JSONB;
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_source_check";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_source_check" CHECK (
  ("source" IS NULL) = ("kind" IS NULL) AND ("source" IS NOT NULL OR "detail" IS NULL) AND ("source" IS NULL OR NOT "is_manual")
);
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_input_check";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_input_check" CHECK (("source" IS NOT DISTINCT FROM 'INPUT') = ("input_id" IS NOT NULL));
ALTER TABLE "payslip_lines" DROP CONSTRAINT IF EXISTS "payslip_lines_input_id_fkey";
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_input_id_fkey" FOREIGN KEY ("input_id") REFERENCES "hr_pay_inputs"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "payslip_lines_input_id_idx" ON "payslip_lines"("input_id");
