-- HR: what a company enters for the new payroll: its first month, the registration for PF and ESI, the places that take
-- professional tax, and what each pay part is. A run says how it was made, and a payslip which month it is for. Runs and
-- payslips that are there stay as they were. Idempotent.
--
-- Rollback: once a company has a first month, no server goes back below this one. Before going back no row of hr_payroll may
-- have a first_month: the Owner takes the start back, then the switch hr-payroll goes off, then comes the older server. It
-- runs on this schema, because the defaults and the trigger fill what it does not know. To undo the schema as well:
--   DROP TRIGGER trg_payslips_months ON payslips; DROP FUNCTION payslip_months_from_run();
--   ALTER TABLE payslips DROP COLUMN for_year, DROP COLUMN for_month;
--   ALTER TABLE payroll_runs DROP COLUMN method, DROP COLUMN type, DROP COLUMN owner_only, DROP COLUMN rules,
--     DROP COLUMN wage_method, DROP COLUMN pf_admin, DROP COLUMN entry_no;
--   CREATE UNIQUE INDEX payroll_runs_company_id_period_year_period_month_key ON payroll_runs(company_id, period_year, period_month);
--   ALTER TABLE salary_components DROP COLUMN kind, DROP COLUMN wage_group;
--   ALTER TABLE hr_shop_rules DROP COLUMN state, DROP COLUMN local_body_id;
--   DROP TABLE hr_local_body_rates, hr_local_bodies, hr_payroll;
--   DROP TYPE "PayrollMethod", "PayrollRunType", "SalaryPartKind", "SalaryWageGroup", "HrLocalBodyKind";

DO $$ BEGIN CREATE TYPE "PayrollMethod" AS ENUM ('SIMPLE', 'FULL'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "PayrollRunType" AS ENUM ('MONTHLY', 'LEAVER', 'EXTRA'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SalaryPartKind" AS ENUM ('BASIC', 'DEARNESS', 'HOUSE_RENT', 'TRAVEL', 'COMMISSION', 'BONUS', 'SPECIAL', 'OTHER', 'BILL_REFUND', 'DAMAGE', 'HOUSING', 'AMENITY', 'WELFARE_LOAN', 'COOPERATIVE', 'UNION', 'OLD_STATUTORY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SalaryWageGroup" AS ENUM ('FULL', 'ALLOWANCE', 'NEVER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLocalBodyKind" AS ENUM ('TOWN', 'CHENNAI', 'VILLAGE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- SIMPLE: a run made the way it was before the new payroll. It has nothing of what only the new one knows.
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "method" "PayrollMethod" NOT NULL DEFAULT 'SIMPLE';
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "type" "PayrollRunType" NOT NULL DEFAULT 'MONTHLY';
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "owner_only" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "rules" JSONB;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "wage_method" VARCHAR(20);
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "pf_admin" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "entry_no" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "payroll_runs" DROP CONSTRAINT IF EXISTS "payroll_runs_simple_check";
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_simple_check" CHECK (
  "method" = 'FULL' OR ("type" = 'MONTHLY' AND NOT "owner_only" AND "rules" IS NULL AND "wage_method" IS NULL AND "pf_admin" = 0 AND "entry_no" = 0)
);
-- One monthly run for each month, and beside it one of the Owner. Leaver and extra runs have no such limit.
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_runs_one_monthly_key" ON "payroll_runs"("company_id", "period_year", "period_month", "owner_only") WHERE "type" = 'MONTHLY';
DROP INDEX IF EXISTS "payroll_runs_company_id_period_year_period_month_key";

-- A payslip that exists belongs to the month of its run. Payslips have forced row-level security: reach those of every company for this change only.
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "for_year" INTEGER;
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "for_month" INTEGER;
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "payslips" p SET "for_year" = r."period_year", "for_month" = r."period_month"
FROM "payroll_runs" r
WHERE r."id" = p."run_id" AND (p."for_year" IS NULL OR p."for_month" IS NULL);
SELECT set_config('app.allow_unscoped_access', '', false);
ALTER TABLE "payslips" ALTER COLUMN "for_year" SET NOT NULL;
ALTER TABLE "payslips" ALTER COLUMN "for_month" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "payslips_run_id_employee_id_for_year_for_month_key" ON "payslips"("run_id", "employee_id", "for_year", "for_month");

-- A server from before these columns leaves the months of a payslip empty: they are those of its run.
CREATE OR REPLACE FUNCTION payslip_months_from_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.for_year IS NULL OR NEW.for_month IS NULL THEN
    SELECT r.period_year, r.period_month INTO NEW.for_year, NEW.for_month FROM payroll_runs r WHERE r.id = NEW.run_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_payslips_months ON "payslips";
CREATE TRIGGER trg_payslips_months BEFORE INSERT ON "payslips" FOR EACH ROW EXECUTE FUNCTION payslip_months_from_run();

-- What a pay part is, and how an earning counts for PF and ESI. Parts that exist keep both empty, because only HR knows what they are.
ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "kind" "SalaryPartKind";
ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "wage_group" "SalaryWageGroup";
ALTER TABLE "salary_components" DROP CONSTRAINT IF EXISTS "salary_components_kind_check";
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_kind_check" CHECK (
  ("kind" IN ('DAMAGE', 'HOUSING', 'AMENITY', 'WELFARE_LOAN', 'COOPERATIVE', 'UNION', 'OLD_STATUTORY')) = ("type" = 'DEDUCTION')
);
ALTER TABLE "salary_components" DROP CONSTRAINT IF EXISTS "salary_components_wage_group_check";
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_wage_group_check" CHECK (("wage_group" IS NOT NULL) = ("kind" IS NOT NULL AND "type" = 'EARNING'));

-- One row for a company, made by the first change. ended_lines: the pay lines that the start has ended.
CREATE TABLE IF NOT EXISTS "hr_payroll" (
    "company_id" UUID NOT NULL,
    "first_month" DATE,
    "ended_lines" JSONB NOT NULL DEFAULT '[]',
    "default_shop_id" UUID,
    "pf_registered" BOOLEAN,
    "pf_code" VARCHAR(30),
    "pf_since" DATE,
    "esi_registered" BOOLEAN,
    "esi_code" VARCHAR(30),
    "esi_since" DATE,
    "version" INTEGER NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_payroll_pkey" PRIMARY KEY ("company_id"),
    CONSTRAINT "hr_payroll_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_payroll_default_shop_id_fkey" FOREIGN KEY ("default_shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_payroll_first_month_check" CHECK (EXTRACT(DAY FROM "first_month") = 1 AND "first_month" >= '2026-10-01'),
    -- No answer yet (NULL) is no registration either: the code and its day are there exactly when the answer is yes.
    CONSTRAINT "hr_payroll_pf_check" CHECK (("pf_registered" IS TRUE) = ("pf_code" IS NOT NULL) AND ("pf_code" IS NULL) = ("pf_since" IS NULL)),
    CONSTRAINT "hr_payroll_esi_check" CHECK (("esi_registered" IS TRUE) = ("esi_code" IS NOT NULL) AND ("esi_code" IS NULL) = ("esi_since" IS NULL))
);

-- A town, Chennai or a village that takes professional tax.
CREATE TABLE IF NOT EXISTS "hr_local_bodies" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" "HrLocalBodyKind" NOT NULL,
    CONSTRAINT "hr_local_bodies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_local_bodies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Its amounts from a half-year on, until the next line. Only what HR has confirmed.
CREATE TABLE IF NOT EXISTS "hr_local_body_rates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "local_body_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "amounts" INTEGER[] NOT NULL,
    "document" VARCHAR(200) NOT NULL,
    "document_date" DATE NOT NULL,
    "confirmed_by_id" UUID NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_local_body_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_local_body_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_local_body_rates_local_body_id_fkey" FOREIGN KEY ("local_body_id") REFERENCES "hr_local_bodies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_local_body_rates_valid_from_check" CHECK (EXTRACT(DAY FROM "valid_from") = 1 AND EXTRACT(MONTH FROM "valid_from") IN (4, 10)),
    CONSTRAINT "hr_local_body_rates_amounts_check" CHECK (cardinality("amounts") = 6)
);

CREATE INDEX IF NOT EXISTS "hr_payroll_default_shop_id_idx" ON "hr_payroll"("default_shop_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_local_bodies_company_id_name_key" ON "hr_local_bodies"("company_id", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_local_body_rates_local_body_id_valid_from_key" ON "hr_local_body_rates"("local_body_id", "valid_from");
CREATE INDEX IF NOT EXISTS "hr_local_body_rates_company_id_idx" ON "hr_local_body_rates"("company_id");

-- The state of a shop, and the place that gets the professional tax of the people there.
ALTER TABLE "hr_shop_rules" ADD COLUMN IF NOT EXISTS "state" VARCHAR(2);
ALTER TABLE "hr_shop_rules" ADD COLUMN IF NOT EXISTS "local_body_id" UUID;
ALTER TABLE "hr_shop_rules" DROP CONSTRAINT IF EXISTS "hr_shop_rules_local_body_id_fkey";
ALTER TABLE "hr_shop_rules" ADD CONSTRAINT "hr_shop_rules_local_body_id_fkey" FOREIGN KEY ("local_body_id") REFERENCES "hr_local_bodies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hr_shop_rules" DROP CONSTRAINT IF EXISTS "hr_shop_rules_place_check";
ALTER TABLE "hr_shop_rules" ADD CONSTRAINT "hr_shop_rules_place_check" CHECK ("local_body_id" IS NULL OR "state" IS NOT NULL);
CREATE INDEX IF NOT EXISTS "hr_shop_rules_local_body_id_idx" ON "hr_shop_rules"("local_body_id");

-- Tenant isolation (fail closed, company scoped), as for hr_company_rules.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_payroll', 'hr_local_bodies', 'hr_local_body_rates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- 'TN' is Tamil Nadu; without a state it is the law of all India. 1900-01-01: for every day that can come up here.
SELECT set_config('app.hr_law_migration', 'true', false);
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('', 'PF_CEILING', '2026-09-17', '{"monthly": 25000}', 'Labour Ministry S.O. 5109(E)', '2026-12-23'),
  ('', 'PF_RATE', '2025-11-21', '{"employee": 12, "employer": 12}', 'S.O. 3582(E) of 1 July 2026', '2026-12-23'),
  ('', 'PF_PENSION', '2026-06-29', '{"percent": 8.33, "untilAge": 58}', 'S.O. 3580(E); Employees'' Pension Scheme 2026', '2026-12-23'),
  ('', 'PF_INSURANCE', '2026-06-29', '{"percent": 0.5}', 'S.O. 3581(E)', '2026-12-23'),
  ('', 'PF_ADMIN', '2018-06-01', '{"percent": 0.5, "least": 500, "leastWithoutMembers": 75}', 'EPFO, FAQ on the wage ceiling, autumn 2026', '2026-12-23'),
  ('', 'PF_PEOPLE', '2025-11-21', '{"people": 20}', 'Code on Social Security 2020', '2026-12-23'),
  ('', 'ESI_CEILING', '2026-11-21', '{"monthly": 21000, "withDisability": 25000}', 'S.O. 6339(E)', '2026-12-23'),
  ('', 'ESI_RATE', '2026-05-08', '{"employee": 0.75, "employer": 3.25}', 'Social Security (Central) Rules 2026', '2026-12-23'),
  ('', 'ESI_NO_SHARE', '2026-11-21', '{"daily": 176, "days": 26}', 'S.O. 6338(E)', '2026-12-23'),
  ('', 'ESI_PEOPLE', '2025-11-21', '{"people": 10}', 'Code on Social Security 2020', '2026-12-23'),
  ('', 'WAGES_ALLOWANCES', '2025-11-21', '{"percent": 50}', 'Code on Social Security 2020, s. 2(88)', '2026-12-23'),
  ('TN', 'PT_TOWN', '2018-04-01', '{"upTo": [21000, 30000, 45000, 60000, 75000], "amounts": [0, 135, 315, 690, 1025, 1250], "cutMonths": [8, 1], "payBy": ["09-30", "03-31"], "notFor": ["Coimbatore", "Salem"]}', 'Tamil Nadu Urban Local Bodies Rules 2023', '2026-12-23'),
  ('TN', 'PT_CHENNAI', '2024-10-01', '{"upTo": [21000, 30000, 45000, 60000, 75000], "amounts": [0, 180, 425, 930, 1025, 1250], "cutMonths": [8, 1], "payBy": ["09-30", "03-31"]}', 'Greater Chennai Corporation, notice of 30 December 2024', '2026-12-23'),
  ('TN', 'PT_VILLAGE', '1900-01-01', '{"upTo": [21000, 30000, 45000, 60000, 75000], "amounts": [0, 60, 150, 300, 450, 600], "cutMonths": [8, 1], "payBy": ["09-15", "02-15"]}', 'Tamil Nadu Panchayats Act 1994, ch. IX-A; G.O. (Ms) 8 of 2000', '2026-12-23'),
  ('', 'PT_LIMIT', '1900-01-01', '{"yearly": 2500}', 'Constitution, as state laws restate it', '2026-12-23'),
  ('TN', 'LWF_AMOUNT', '2022-12-02', '{"employee": 20, "employer": 40}', 'Tamil Nadu Gazette Extraordinary 538 of 2022', '2026-12-23'),
  ('TN', 'LWF_WHO', '2018-03-14', '{"people": 5, "days": 30, "supervisorUpTo": 15000}', 'Tamil Nadu Labour Welfare Fund Act 1972', '2026-12-23'),
  ('TN', 'LWF_DATES', '2021-01-01', '{"month": 12, "payBy": "01-31"}', 'Labour Welfare Board, notices for 2021 and 2025', '2026-12-23'),
  ('', 'TAX_FREE_PAY', '2026-04-01', '{"yearly": 1275000}', 'Own sum from the Income-tax Act 2025 and the Finance Act 2026', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);
