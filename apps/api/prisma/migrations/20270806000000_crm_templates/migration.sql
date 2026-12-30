-- CRM step 2 (#1092): the company's own WhatsApp messages.
-- Rollback: drop table crm_wa_templates.

-- CreateTable
CREATE TABLE "crm_wa_templates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "waba_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "variables" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rejected_reason" TEXT,
    "meta_template_id" TEXT,
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_wa_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crm_wa_templates_company_id_waba_id_name_language_key" ON "crm_wa_templates"("company_id", "waba_id", "name", "language");

-- AddForeignKey
ALTER TABLE "crm_wa_templates" ADD CONSTRAINT "crm_wa_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE "crm_wa_templates" ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "rls_crm_wa_templates_company" ON "crm_wa_templates";
  EXECUTE format('CREATE POLICY "rls_crm_wa_templates_company" ON "crm_wa_templates" USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE "crm_wa_templates" FORCE ROW LEVEL SECURITY;
END $$;
