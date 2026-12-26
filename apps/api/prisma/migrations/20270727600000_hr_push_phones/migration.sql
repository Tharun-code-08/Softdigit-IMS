-- HR: where the HR app gets its pushes, one row for each sign-in on a phone, with what was told there already. Idempotent.
--
-- Rollback: DROP TABLE hr_push_phones;

CREATE TABLE IF NOT EXISTS "hr_push_phones" (
    "session_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "token" VARCHAR(1024) NOT NULL,
    "registered_at" TIMESTAMPTZ(6) NOT NULL,
    "looked_at" TIMESTAMPTZ(6) NOT NULL,
    "look_again_at" TIMESTAMPTZ(6) NOT NULL,
    "told" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    CONSTRAINT "hr_push_phones_pkey" PRIMARY KEY ("session_id"),
    CONSTRAINT "hr_push_phones_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_push_phones_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_push_phones_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_push_phones_token_key" ON "hr_push_phones"("token");
CREATE INDEX IF NOT EXISTS "hr_push_phones_company_id_idx" ON "hr_push_phones"("company_id");
CREATE INDEX IF NOT EXISTS "hr_push_phones_employee_id_idx" ON "hr_push_phones"("employee_id");

-- Tenant isolation (fail closed, company scoped), as for hr_opened_notices.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_push_phones ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_push_phones_company ON hr_push_phones;
  EXECUTE format('CREATE POLICY rls_hr_push_phones_company ON hr_push_phones USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_push_phones FORCE ROW LEVEL SECURITY;
END $$;
