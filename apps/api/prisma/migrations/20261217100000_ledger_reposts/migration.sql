-- Reposting (accounting roadmap slice 8.2b): a document's voucher posted again with the books' current accounts (its old
-- voucher reversed), or a missing one posted. Each is recorded here with the vouchers involved and why.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'LedgerRepostKind') THEN
    CREATE TYPE "LedgerRepostKind" AS ENUM ('POSTED_MISSING', 'REPOSTED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "ledger_reposts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "kind" "LedgerRepostKind" NOT NULL,
    "document_type" TEXT NOT NULL,
    "document_id" UUID NOT NULL,
    "document_number" TEXT NOT NULL,
    "document_date" DATE NOT NULL,
    "reversed_voucher_id" UUID,
    "voucher_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "ledger_reposts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_reposts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ledger_reposts_company_id_created_at_idx" ON "ledger_reposts"("company_id", "created_at");
CREATE INDEX IF NOT EXISTS "ledger_reposts_document_id_idx" ON "ledger_reposts"("document_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  ALTER TABLE ledger_reposts ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_ledger_reposts_company ON ledger_reposts;
  EXECUTE format('CREATE POLICY rls_ledger_reposts_company ON ledger_reposts USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE ledger_reposts FORCE ROW LEVEL SECURITY;
END $$;
