-- CRM round 2, step 1D (#1171): email templates, and lists of people, companies and deals beside leads.
-- Additive. Rollback: older code shows an import of people or companies as one of leads and cannot take it back.
CREATE TABLE "crm_email_templates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_email_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "crm_email_templates_company_id_name_idx" ON "crm_email_templates"("company_id", "name");
ALTER TABLE "crm_email_templates" ADD CONSTRAINT "crm_email_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "crm_imports" ADD COLUMN "what" TEXT NOT NULL DEFAULT 'leads', ADD COLUMN "updated" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "old_values" JSONB;
ALTER TABLE "crm_contacts" ADD COLUMN "import_id" UUID;
ALTER TABLE "crm_organisations" ADD COLUMN "import_id" UUID;
CREATE INDEX "crm_contacts_import_id_idx" ON "crm_contacts"("import_id");
CREATE INDEX "crm_organisations_import_id_idx" ON "crm_organisations"("import_id");
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "crm_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_organisations" ADD CONSTRAINT "crm_organisations_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "crm_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_email_templates ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_email_templates_company ON crm_email_templates;
  EXECUTE format('CREATE POLICY rls_crm_email_templates_company ON crm_email_templates USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_email_templates FORCE ROW LEVEL SECURITY;
END $$;
