-- CRM step 2 (#1092): lead forms and what comes in through them.
-- Rollback: drop table crm_submission_files, crm_submissions, crm_form_versions, crm_forms; drop type "CrmSubmissionState", "CrmSubmissionVia".

-- CreateEnum
CREATE TYPE "CrmSubmissionVia" AS ENUM ('FORM', 'HOOK', 'GOOGLE');

-- CreateEnum
CREATE TYPE "CrmSubmissionState" AS ENUM ('NEW', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "crm_forms" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "wa_code" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "campaign" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "hook_hash" TEXT,
    "google_hash" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_form_versions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_form_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_submissions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "via" "CrmSubmissionVia" NOT NULL,
    "external_id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "is_test" BOOLEAN NOT NULL DEFAULT false,
    "state" "CrmSubmissionState" NOT NULL DEFAULT 'NEW',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "person_id" UUID,
    "lead_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "crm_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_submission_files" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_submission_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crm_forms_public_key_key" ON "crm_forms"("public_key");

-- CreateIndex
CREATE UNIQUE INDEX "crm_forms_company_id_wa_code_key" ON "crm_forms"("company_id", "wa_code");

-- CreateIndex
CREATE UNIQUE INDEX "crm_form_versions_form_id_version_key" ON "crm_form_versions"("form_id", "version");

-- CreateIndex
CREATE INDEX "crm_submissions_state_created_at_idx" ON "crm_submissions"("state", "created_at");

-- CreateIndex
CREATE INDEX "crm_submissions_form_id_created_at_idx" ON "crm_submissions"("form_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_submissions_company_id_lead_id_idx" ON "crm_submissions"("company_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_submissions_company_id_form_id_via_external_id_key" ON "crm_submissions"("company_id", "form_id", "via", "external_id");

-- CreateIndex
CREATE INDEX "crm_submission_files_submission_id_idx" ON "crm_submission_files"("submission_id");

-- AddForeignKey
ALTER TABLE "crm_forms" ADD CONSTRAINT "crm_forms_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_form_versions" ADD CONSTRAINT "crm_form_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_form_versions" ADD CONSTRAINT "crm_form_versions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "crm_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_submissions" ADD CONSTRAINT "crm_submissions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_submission_files" ADD CONSTRAINT "crm_submission_files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_submission_files" ADD CONSTRAINT "crm_submission_files_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "crm_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['crm_forms', 'crm_form_versions', 'crm_submissions', 'crm_submission_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
