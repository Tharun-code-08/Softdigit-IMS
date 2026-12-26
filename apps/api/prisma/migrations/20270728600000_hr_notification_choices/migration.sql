-- HR: what a person does not want their phone to tell them. A row stands for a switch that is off. Idempotent.
--
-- Rollback: DROP TABLE hr_silent_topics; DROP TYPE "HrNotificationTopic";

DO $$ BEGIN
  CREATE TYPE "HrNotificationTopic" AS ENUM ('APPROVALS', 'ATTENDANCE', 'PAYSLIPS', 'GENERAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "hr_silent_topics" (
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "topic" "HrNotificationTopic" NOT NULL,
    CONSTRAINT "hr_silent_topics_pkey" PRIMARY KEY ("employee_id", "topic"),
    CONSTRAINT "hr_silent_topics_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_silent_topics_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_silent_topics_company_id_idx" ON "hr_silent_topics"("company_id");

-- Tenant isolation (fail closed, company scoped), as for hr_opened_notices.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_silent_topics ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_silent_topics_company ON hr_silent_topics;
  EXECUTE format('CREATE POLICY rls_hr_silent_topics_company ON hr_silent_topics USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_silent_topics FORCE ROW LEVEL SECURITY;
END $$;
