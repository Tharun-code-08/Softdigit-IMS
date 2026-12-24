-- HR: documents of staff, the father's or husband's name, and a version of each record. Idempotent.
--
-- Rollback: delete the files whose storage_key stands in hr_document_files, then
--   DROP TABLE hr_document_files, hr_documents; DROP TYPE "HrDocumentKind", "HrDocumentType";
--   ALTER TABLE employees DROP COLUMN father_or_husband_name, DROP COLUMN father_or_husband, DROP COLUMN record_version;
--   DROP TYPE "HrFatherOrHusband".

DO $$ BEGIN CREATE TYPE "HrDocumentKind" AS ENUM ('ID_PROOF', 'ADDRESS_PROOF', 'BANK_PROOF', 'APPOINTMENT_LETTER', 'CONTRACT', 'CERTIFICATE', 'NOTICE_SIGNED', 'BANK_YES_SIGNED', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrDocumentType" AS ENUM ('PDF', 'JPEG', 'PNG'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrFatherOrHusband" AS ENUM ('FATHER', 'HUSBAND'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- One that was deleted stays, without its title.
CREATE TABLE IF NOT EXISTS "hr_documents" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "kind" "HrDocumentKind" NOT NULL,
    "title" VARCHAR(100),
    "ends_on" DATE,
    "type" "HrDocumentType" NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "aadhaar_covered" BOOLEAN NOT NULL,
    "added_by_id" UUID,
    "added_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "changed_by_id" UUID,
    "changed_at" TIMESTAMPTZ(6),
    "deleted_by_id" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "delete_reason" VARCHAR(500),
    CONSTRAINT "hr_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_documents_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The row comes before the file and goes after it, so no file is ever without one. The file is encrypted, and its key is
-- here, sealed with the vault. Without a document it belongs to an upload that broke off, and the daily job deletes both.
CREATE TABLE IF NOT EXISTS "hr_document_files" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "document_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "goes_at" TIMESTAMPTZ(6),
    "storage_key" TEXT NOT NULL,
    "kek_id" VARCHAR(32) NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    CONSTRAINT "hr_document_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_document_files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_document_files_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "hr_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- Per employee: the same key of somebody else is another document, so an answer never tells that a key exists elsewhere.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_documents_employee_id_key_key" ON "hr_documents"("employee_id", "key");
-- Which ones end soon.
CREATE INDEX IF NOT EXISTS "hr_documents_company_id_ends_on_idx" ON "hr_documents"("company_id", "ends_on");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_document_files_document_id_key" ON "hr_document_files"("document_id");
CREATE INDEX IF NOT EXISTS "hr_document_files_company_id_idx" ON "hr_document_files"("company_id");
-- For the daily deletion, which goes over all companies.
CREATE INDEX IF NOT EXISTS "hr_document_files_goes_at_idx" ON "hr_document_files"("goes_at");

ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "father_or_husband_name" VARCHAR(150);
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "father_or_husband" "HrFatherOrHusband";
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "record_version" INTEGER NOT NULL DEFAULT 1;

-- Tenant isolation (fail closed, company scoped), as for hr_job_lines.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_documents', 'hr_document_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
