-- GSTR-2B reconciliation (accounting roadmap 2, slice 9.1): the GSTR-2B a company downloads from the GST portal,
-- one per GSTIN and month, and each supplier document in it with the bill or supplier return it was matched to.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'Gstr2bDocumentType') THEN
    CREATE TYPE "Gstr2bDocumentType" AS ENUM ('INVOICE', 'DEBIT_NOTE', 'CREDIT_NOTE');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "gstr2b_imports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "period" DATE NOT NULL,
    "generated_on" DATE,
    "file_names" TEXT[],
    "file_hash" TEXT NOT NULL,
    "document_count" INTEGER NOT NULL,
    "skipped" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    CONSTRAINT "gstr2b_imports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gstr2b_imports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- One 2B per GSTIN and month.
CREATE UNIQUE INDEX IF NOT EXISTS "gstr2b_imports_company_id_gstin_period_key" ON "gstr2b_imports"("company_id", "gstin", "period");
CREATE INDEX IF NOT EXISTS "gstr2b_imports_company_id_period_idx" ON "gstr2b_imports"("company_id", "period");

CREATE TABLE IF NOT EXISTS "gstr2b_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "section" TEXT NOT NULL,
    "document_type" "Gstr2bDocumentType" NOT NULL,
    "supplier_gstin" TEXT NOT NULL,
    "supplier_name" TEXT,
    "number" TEXT NOT NULL,
    "number_key" TEXT NOT NULL,
    "original_number" TEXT,
    "document_date" DATE NOT NULL,
    "place_of_supply" TEXT,
    "reverse_charge" BOOLEAN NOT NULL DEFAULT false,
    "itc_available" BOOLEAN NOT NULL DEFAULT true,
    "itc_reason" TEXT,
    "supplier_filed_on" DATE,
    "supplier_period" TEXT,
    "taxable_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "igst" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "sgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cess" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "document_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "supplier_bill_id" UUID,
    "supplier_return_id" UUID,
    "matched_by" TEXT,
    "matched_by_id" UUID,
    "matched_at" TIMESTAMPTZ(6),
    "accepted_note" TEXT,
    "accepted_by_id" UUID,
    "accepted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gstr2b_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gstr2b_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gstr2b_documents_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "gstr2b_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gstr2b_documents_supplier_bill_id_fkey" FOREIGN KEY ("supplier_bill_id") REFERENCES "supplier_bill_header"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "gstr2b_documents_supplier_return_id_fkey" FOREIGN KEY ("supplier_return_id") REFERENCES "supplier_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- A bill or supplier return is matched to one 2B document at most, across all months.
CREATE UNIQUE INDEX IF NOT EXISTS "gstr2b_documents_supplier_bill_id_key" ON "gstr2b_documents"("supplier_bill_id");
CREATE UNIQUE INDEX IF NOT EXISTS "gstr2b_documents_supplier_return_id_key" ON "gstr2b_documents"("supplier_return_id");
CREATE INDEX IF NOT EXISTS "gstr2b_documents_import_id_idx" ON "gstr2b_documents"("import_id");
CREATE INDEX IF NOT EXISTS "gstr2b_documents_company_id_supplier_gstin_idx" ON "gstr2b_documents"("company_id", "supplier_gstin");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gstr2b_imports', 'gstr2b_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
