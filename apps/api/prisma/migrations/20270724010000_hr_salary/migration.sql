-- HR: the salary of a person for the new payroll. A pay part can be a percentage of another one, a change of pay can say why,
-- and each person has decisions by month about PF and ESI, with the few facts they ask for. Pay that is there stays an amount.
-- Writes no rows. Idempotent.
--
-- Rollback: once a percentage line exists, no server goes back below this one: an older one would pay 40% as 40 rupees.
-- Before that the older server runs on this schema and does not know the covers. To undo the schema as well:
--   DROP TABLE hr_person_statutory, hr_pf_covers, hr_esi_covers;
--   ALTER TABLE employee_salary_structure_lines DROP COLUMN unit, DROP COLUMN reason;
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

-- A line says itself what its number is, so amounts go on when their part becomes a percentage.
ALTER TABLE "employee_salary_structure_lines" ADD COLUMN IF NOT EXISTS "unit" "PayLineUnit" NOT NULL DEFAULT 'AMOUNT';
ALTER TABLE "employee_salary_structure_lines" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(500);
ALTER TABLE "employee_salary_structure_lines" DROP CONSTRAINT IF EXISTS "employee_salary_structure_lines_unit_check";
ALTER TABLE "employee_salary_structure_lines" ADD CONSTRAINT "employee_salary_structure_lines_unit_check" CHECK ("unit" = 'AMOUNT' OR ("amount" > 0 AND "amount" <= 1000));

-- One row for a person, made by the first cover or fact. version: goes up with each of them.
CREATE TABLE IF NOT EXISTS "hr_person_statutory" (
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "disability_from" DATE,
    "not_paid_from" DATE,
    "not_paid_reason" VARCHAR(500),
    "version" INTEGER NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_person_statutory_pkey" PRIMARY KEY ("employee_id"),
    CONSTRAINT "hr_person_statutory_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_person_statutory_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_person_statutory_not_paid_check" CHECK (("not_paid_from" IS NULL) = ("not_paid_reason" IS NULL) AND EXTRACT(DAY FROM "not_paid_from") = 1)
);

-- Whether a person is in PF from a month on, until the next line. The first line holds for every month before it too.
-- proposed: what the server proposed then, empty when it could only ask.
CREATE TABLE IF NOT EXISTS "hr_pf_covers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "cover" "HrPfCoverKind" NOT NULL,
    "employee_on" "HrPfBase" NOT NULL,
    "employer_on" "HrPfBase" NOT NULL,
    "proposed" "HrPfCoverKind",
    "reason" VARCHAR(500),
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_pf_covers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_pf_covers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_pf_covers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_pf_covers_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "hr_pf_covers_employer_on_check" CHECK ("employer_on" = 'CEILING' OR "employee_on" = 'FULL_PAY'),
    CONSTRAINT "hr_pf_covers_out_check" CHECK ("cover" <> 'OUT' OR ("employee_on" = 'CEILING' AND "employer_on" = 'CEILING'))
);

-- The same for ESI. until: the last day of the half-year in which somebody above the limit still stays in.
CREATE TABLE IF NOT EXISTS "hr_esi_covers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "cover" "HrEsiCoverKind" NOT NULL,
    "until" DATE,
    "proposed" "HrEsiCoverKind",
    "reason" VARCHAR(500),
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_esi_covers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_esi_covers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_esi_covers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_esi_covers_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "hr_esi_covers_until_check" CHECK (
        ("cover" = 'UNTIL_PERIOD_END') = ("until" IS NOT NULL)
        AND (EXTRACT(MONTH FROM "until"), EXTRACT(DAY FROM "until")) IN ((3, 31), (9, 30))
    )
);

CREATE INDEX IF NOT EXISTS "hr_person_statutory_company_id_idx" ON "hr_person_statutory"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_pf_covers_employee_id_month_key" ON "hr_pf_covers"("employee_id", "month");
CREATE INDEX IF NOT EXISTS "hr_pf_covers_company_id_idx" ON "hr_pf_covers"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_esi_covers_employee_id_month_key" ON "hr_esi_covers"("employee_id", "month");
CREATE INDEX IF NOT EXISTS "hr_esi_covers_company_id_idx" ON "hr_esi_covers"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_person_statutory', 'hr_pf_covers', 'hr_esi_covers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
