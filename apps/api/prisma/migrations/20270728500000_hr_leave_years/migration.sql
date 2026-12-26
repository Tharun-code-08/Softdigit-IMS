-- HR: who confirmed the end of a leave year, and when. What came over and what lapsed are lines of hr_leave_lines. A new table only,
-- nothing old is changed. Idempotent.
--
-- Going back: deploy the older server. It adds up the lines of a year end like any other line, so it shows the same balances of the
-- new year. DROP TABLE hr_leave_years; loses who confirmed a year; the lines stay.

-- year: the one in which the leave year begins. nr: 1 for the first yes, and one more each time that something had changed since.
-- key: made once by the page, so one that is sent twice is written once.
CREATE TABLE IF NOT EXISTS "hr_leave_years" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "year" SMALLINT NOT NULL,
    "nr" SMALLINT NOT NULL,
    "key" UUID NOT NULL,
    "people" INTEGER NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_by_id" UUID,
    CONSTRAINT "hr_leave_years_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_leave_years_nr_check" CHECK ("nr" >= 1),
    CONSTRAINT "hr_leave_years_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_years_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_years_company_id_year_nr_key" ON "hr_leave_years"("company_id", "year", "nr");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_years_company_id_key_key" ON "hr_leave_years"("company_id", "key");
CREATE INDEX IF NOT EXISTS "hr_leave_years_confirmed_by_id_idx" ON "hr_leave_years"("confirmed_by_id");

-- Tenant isolation (fail closed, company scoped), as for hr_leave_lines.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE "hr_leave_years" ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "rls_hr_leave_years_company" ON "hr_leave_years";
  EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_hr_leave_years_company', 'hr_leave_years', cond, cond);
  ALTER TABLE "hr_leave_years" FORCE ROW LEVEL SECURITY;
END $$;
