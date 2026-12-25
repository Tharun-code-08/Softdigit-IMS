-- HR: a day that HR has looked at and leaves as it is. It counts only while nothing about the day changes. Idempotent.
--
-- Going back: deploy the older server. It does not know the table, and these days wait again. DROP TABLE hr_day_kept; loses only these notes.

-- Lines are only added, and the newest one of a day counts. basis: what the day was then, as in hr_day_corrections.
CREATE TABLE IF NOT EXISTS "hr_day_kept" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "basis" JSONB NOT NULL,
    "kept_at" TIMESTAMPTZ(6) NOT NULL,
    "kept_by_id" UUID,
    CONSTRAINT "hr_day_kept_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_day_kept_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_day_kept_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_day_kept_kept_by_id_fkey" FOREIGN KEY ("kept_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_day_kept_employee_id_date_idx" ON "hr_day_kept"("employee_id", "date");
CREATE INDEX IF NOT EXISTS "hr_day_kept_company_id_idx" ON "hr_day_kept"("company_id");
CREATE INDEX IF NOT EXISTS "hr_day_kept_kept_by_id_idx" ON "hr_day_kept"("kept_by_id");

-- Tenant isolation (fail closed, company scoped), as for the corrections.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_day_kept ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_day_kept_company ON hr_day_kept;
  EXECUTE format('CREATE POLICY rls_hr_day_kept_company ON hr_day_kept USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_day_kept FORCE ROW LEVEL SECURITY;
END $$;
