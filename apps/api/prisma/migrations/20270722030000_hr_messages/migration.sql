-- HR: how far each person who decides was told of what waits, and which notices a person has opened in the HR app. Idempotent.
--
-- Rollback: DROP TABLE hr_waiting_messages; DROP TABLE hr_opened_notices;

CREATE TABLE IF NOT EXISTS "hr_waiting_messages" (
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "looked_at" TIMESTAMPTZ(6) NOT NULL,
    "told_until" TIMESTAMPTZ(6),
    "mailed_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_waiting_messages_pkey" PRIMARY KEY ("company_id", "user_id"),
    CONSTRAINT "hr_waiting_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_waiting_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_waiting_messages_user_id_idx" ON "hr_waiting_messages"("user_id");

CREATE TABLE IF NOT EXISTS "hr_opened_notices" (
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "notice_id" VARCHAR(80) NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hr_opened_notices_pkey" PRIMARY KEY ("employee_id", "notice_id"),
    CONSTRAINT "hr_opened_notices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_opened_notices_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_opened_notices_company_id_idx" ON "hr_opened_notices"("company_id");
CREATE INDEX IF NOT EXISTS "hr_opened_notices_opened_at_idx" ON "hr_opened_notices"("opened_at");

-- Tenant isolation (fail closed, company scoped), as for hr_owner_alerts.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_waiting_messages', 'hr_opened_notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
