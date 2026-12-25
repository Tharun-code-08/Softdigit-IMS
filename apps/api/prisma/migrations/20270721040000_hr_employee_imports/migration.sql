-- HR: which files with new employees were saved. Numbers only: no names, no rows and no file name. Idempotent.
--
-- Rollback: DROP TABLE hr_employee_imports;

CREATE TABLE IF NOT EXISTS "hr_employee_imports" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "people" INTEGER NOT NULL,
    "departments" INTEGER NOT NULL,
    "first_code" TEXT NOT NULL,
    "last_code" TEXT NOT NULL,
    "saved_by_id" UUID,
    "saved_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_employee_imports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_employee_imports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The same key again gives the stored answer.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_employee_imports_company_id_key_key" ON "hr_employee_imports"("company_id", "key");
-- Whether a file was saved before.
CREATE INDEX IF NOT EXISTS "hr_employee_imports_company_id_checksum_idx" ON "hr_employee_imports"("company_id", "checksum");

-- Tenant isolation (fail closed, company scoped), as for hr_documents.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_employee_imports ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_employee_imports_company ON hr_employee_imports;
  EXECUTE format('CREATE POLICY rls_hr_employee_imports_company ON hr_employee_imports USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_employee_imports FORCE ROW LEVEL SECURITY;
END $$;
