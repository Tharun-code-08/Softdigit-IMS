-- HR: the salary of a person for the new payroll, in three steps. This one: a pay part can be a percentage of another one. Parts
-- that are there stay amounts. Alone, and not with the pay lines (20270724011000_hr_pay_line_units): whoever opens the pay of
-- somebody reads the lines first and then their parts. In one migration, which locks the parts first, the two could wait for
-- each other, and one of them would be ended. Writes no rows. Idempotent.
--
-- Rollback: the release before runs on the schema of all three steps and does not know what came with them. Once a percentage
-- line exists, no server goes back below this one: an older one would pay 40% as 40 rupees. To undo the schema as well, first
-- undo 20270724012000_hr_pay_covers and then 20270724011000_hr_pay_line_units as their notes say, then:
--   ALTER TABLE salary_components DROP COLUMN calc, DROP COLUMN percent_of_id;
--   DROP TYPE "SalaryPartCalc", "PayLineUnit", "HrPfCoverKind", "HrPfBase", "HrEsiCoverKind";

DO $$ BEGIN CREATE TYPE "SalaryPartCalc" AS ENUM ('FIXED', 'PERCENT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "PayLineUnit" AS ENUM ('AMOUNT', 'PERCENT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPfCoverKind" AS ENUM ('PF_AND_PENSION', 'PF_ONLY', 'OUT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPfBase" AS ENUM ('CEILING', 'FULL_PAY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrEsiCoverKind" AS ENUM ('IN', 'UNTIL_PERIOD_END', 'OUT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- How a part is typed from now on: as an amount, or as a percentage of another part. NO ACTION, because the parts of a company
-- that is deleted go together.
ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "calc" "SalaryPartCalc" NOT NULL DEFAULT 'FIXED';
ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "percent_of_id" UUID;
ALTER TABLE "salary_components" DROP CONSTRAINT IF EXISTS "salary_components_percent_of_id_fkey";
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_percent_of_id_fkey" FOREIGN KEY ("percent_of_id") REFERENCES "salary_components"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "salary_components" DROP CONSTRAINT IF EXISTS "salary_components_calc_check";
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_calc_check" CHECK (
  ("calc" = 'PERCENT') = ("percent_of_id" IS NOT NULL) AND "percent_of_id" IS DISTINCT FROM "id"
  AND ("calc" = 'FIXED' OR ("type" = 'EARNING' AND "kind" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "salary_components_percent_of_id_idx" ON "salary_components"("percent_of_id");
