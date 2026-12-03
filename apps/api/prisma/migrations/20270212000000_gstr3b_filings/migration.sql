-- Accounting roadmap 2, slice 9.7: GSTR-3B 4(D)(1). A GSTR-3B marked as filed for a GSTIN's month keeps table 4 as
-- filed and, document by document, the credit it reversed under 4(B)(2) that may be taken back (documents not in the
-- books, tax above the bill). A later month takes it back in 4(A)(5) and shows it in 4(D)(1) once the bill is booked
-- and matched, and its own filing records what it took back, so nothing is taken back twice. Additive only.

CREATE TABLE IF NOT EXISTS "gstr3b_filings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "period" DATE NOT NULL,
    "filed_on" DATE NOT NULL,
    "arn" TEXT,
    "itc_source" TEXT NOT NULL,
    "table4" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "gstr3b_filings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gstr3b_filings_itc_source_check" CHECK ("itc_source" IN ('GSTR2B', 'BOOKS')),
    CONSTRAINT "gstr3b_filings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "gstr3b_filings_company_id_gstin_period_key" ON "gstr3b_filings"("company_id", "gstin", "period");

CREATE TABLE IF NOT EXISTS "gstr3b_filing_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "filing_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT,
    "source_period" DATE NOT NULL,
    "document_key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "igst" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "sgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cess" DECIMAL(14,2) NOT NULL DEFAULT 0,
    CONSTRAINT "gstr3b_filing_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gstr3b_filing_lines_kind_check" CHECK ("kind" IN ('REVERSED', 'RECLAIMED')),
    CONSTRAINT "gstr3b_filing_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gstr3b_filing_lines_filing_id_fkey" FOREIGN KEY ("filing_id") REFERENCES "gstr3b_filings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "gstr3b_filing_lines_filing_id_idx" ON "gstr3b_filing_lines"("filing_id");
CREATE INDEX IF NOT EXISTS "gstr3b_filing_lines_company_id_source_period_idx" ON "gstr3b_filing_lines"("company_id", "source_period");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gstr3b_filings', 'gstr3b_filing_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
