-- CRM step 2 (#1092): leads of Facebook and Instagram forms.
-- Rollback: drop table crm_meta_pages. The value META of "CrmSubmissionVia" can stay: nothing writes it without the code.

-- AlterEnum
ALTER TYPE "CrmSubmissionVia" ADD VALUE 'META';

-- CreateTable
CREATE TABLE "crm_meta_pages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "page_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "access_token" TEXT NOT NULL,
    "form_id" UUID,
    "last_error" TEXT,
    "connected_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_meta_pages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crm_meta_pages_page_id_key" ON "crm_meta_pages"("page_id");

-- CreateIndex
CREATE INDEX "crm_meta_pages_company_id_idx" ON "crm_meta_pages"("company_id");

-- AddForeignKey
ALTER TABLE "crm_meta_pages" ADD CONSTRAINT "crm_meta_pages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_meta_pages" ADD CONSTRAINT "crm_meta_pages_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "crm_forms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_meta_pages ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_meta_pages_company ON crm_meta_pages;
  EXECUTE format('CREATE POLICY rls_crm_meta_pages_company ON crm_meta_pages USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_meta_pages FORCE ROW LEVEL SECURITY;
END $$;
