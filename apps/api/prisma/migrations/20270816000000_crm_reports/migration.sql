-- CRM step 7 (#1097): reports a company builds from the CRM's fixed lists of fields.
-- Rollback: drop the table.
CREATE TABLE "crm_reports" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "shared_roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "on_dashboard" BOOLEAN NOT NULL DEFAULT false,
    "schedule" JSONB,
    "next_send_at" TIMESTAMPTZ(6),
    "last_sent_at" TIMESTAMPTZ(6),
    "last_send_note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "crm_reports_company_id_created_at_idx" ON "crm_reports"("company_id", "created_at");
CREATE INDEX "crm_reports_next_send_at_idx" ON "crm_reports"("next_send_at");

ALTER TABLE "crm_reports" ADD CONSTRAINT "crm_reports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_reports ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_reports_company ON crm_reports;
  EXECUTE format('CREATE POLICY rls_crm_reports_company ON crm_reports USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_reports FORCE ROW LEVEL SECURITY;
END $$;
