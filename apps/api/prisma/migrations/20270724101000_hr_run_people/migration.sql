-- HR: who is in a leaver or an extra run, how soon somebody who leaves has to be paid, and over how many months the value of a day of
-- leave goes. Idempotent.
--
-- Rollback: see 20270724100000_hr_leaver_kinds. To undo the table, only while every run has the type MONTHLY; the rows of the law stay:
--   DROP TABLE hr_run_people;

-- Nobody is added to a run or taken out of it by hand: the draft is deleted, and another one made.
CREATE TABLE IF NOT EXISTS "hr_run_people" (
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    CONSTRAINT "hr_run_people_pkey" PRIMARY KEY ("run_id", "employee_id")
);

CREATE INDEX IF NOT EXISTS "hr_run_people_employee_id_idx" ON "hr_run_people"("employee_id");
CREATE INDEX IF NOT EXISTS "hr_run_people_company_id_idx" ON "hr_run_people"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_payroll.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_run_people ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_run_people_company ON hr_run_people;
  EXECUTE format('CREATE POLICY rls_hr_run_people_company ON hr_run_people USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_run_people FORCE ROW LEVEL SECURITY;
END $$;

SELECT set_config('app.hr_law_migration', 'true', false);
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('', 'LEAVER_PAY', '2025-11-21', '{"workingDays": 2}', 'Code on Wages 2019, s. 17(2)', '2026-12-23'),
  ('TN', 'LEAVE_DAY_PAY', '1900-01-01', '{"months": 3}', 'Tamil Nadu Shops and Establishments Act 1947', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);

-- Last, so that changes to companies, employees and runs wait as short as possible.
DO $$ BEGIN
  ALTER TABLE "hr_run_people"
    ADD CONSTRAINT "hr_run_people_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_run_people_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "hr_run_people_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
