-- HR: what a person still owes the company, and the limit of all deductions of a month. This and each of the next three changes
-- one table of the pay: a migration that holds two of them can wait for somebody who uses both in another order, and they for it.
-- Idempotent.
--
-- Rollback: the server before this one runs on this schema and does not read the table or the new row. To undo it, after the
-- three migrations that follow this one; the row of the law stays:
--   DROP TABLE hr_owed; DROP TYPE "HrOwedKind";

DO $$ BEGIN CREATE TYPE "HrOwedKind" AS ENUM ('ADVANCE', 'OVERPAID', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- OTHER: a deduction that did not fit into the pay of its month: which one, and the run that left it over.
CREATE TABLE IF NOT EXISTS "hr_owed" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "HrOwedKind" NOT NULL,
    "month" DATE,
    "component_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "run_id" UUID,
    "made_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_owed_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_owed_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "hr_owed_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "hr_owed_other_check" CHECK ("kind" <> 'OTHER' OR num_nonnulls("month", "component_id", "run_id") = 3)
);

CREATE INDEX IF NOT EXISTS "hr_owed_company_id_employee_id_idx" ON "hr_owed"("company_id", "employee_id");
CREATE INDEX IF NOT EXISTS "hr_owed_component_id_idx" ON "hr_owed"("component_id");
CREATE INDEX IF NOT EXISTS "hr_owed_run_id_idx" ON "hr_owed"("run_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_owed ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_owed_company ON hr_owed;
  EXECUTE format('CREATE POLICY rls_hr_owed_company ON hr_owed USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_owed FORCE ROW LEVEL SECURITY;
END $$;

SELECT set_config('app.hr_law_migration', 'true', false);
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('', 'DEDUCTIONS_LIMIT', '2025-11-21', '{"percent": 50}', 'Code on Wages 2019, s. 18(3)', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);

-- Last, so that changes to these tables wait as short as possible. A part that is still owed stays: NO ACTION, because all that
-- belongs to a company that is deleted goes together.
DO $$ BEGIN
  ALTER TABLE "hr_owed"
    ADD CONSTRAINT "hr_owed_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_owed_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_owed_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "salary_components"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_owed_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
