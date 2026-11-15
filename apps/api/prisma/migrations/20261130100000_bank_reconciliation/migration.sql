-- Bank reconciliation (accounting roadmap slice 5.2a).
--
-- A posting on a bank ledger clears once: matched to a statement line (the line's date is when it cleared) or cleared
-- by hand with a date (an opening balance, or postings from before statements were imported). Statement lines get a
-- sequence so the last line of a day is known (imports store lines oldest first).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankMatchMethod') THEN
    CREATE TYPE "BankMatchMethod" AS ENUM ('MANUAL', 'AUTO', 'RULE', 'CLEARED');
  END IF;
END $$;

ALTER TABLE "bank_transactions" ADD COLUMN IF NOT EXISTS "seq" BIGSERIAL;

CREATE TABLE IF NOT EXISTS "bank_reconciliation_matches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "bank_transaction_id" UUID,
    "gl_entry_id" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "cleared_on" DATE NOT NULL,
    "method" "BankMatchMethod" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "bank_reconciliation_matches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_reconciliation_matches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_reconciliation_matches_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "company_bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_reconciliation_matches_bank_transaction_id_fkey" FOREIGN KEY ("bank_transaction_id") REFERENCES "bank_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_reconciliation_matches_gl_entry_id_fkey" FOREIGN KEY ("gl_entry_id") REFERENCES "gl_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "bank_reconciliation_matches_gl_entry_id_key" ON "bank_reconciliation_matches"("gl_entry_id");
CREATE INDEX IF NOT EXISTS "bank_reconciliation_matches_company_id_bank_account_id_idx" ON "bank_reconciliation_matches"("company_id", "bank_account_id");
CREATE INDEX IF NOT EXISTS "bank_reconciliation_matches_bank_transaction_id_idx" ON "bank_reconciliation_matches"("bank_transaction_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE bank_reconciliation_matches ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_bank_reconciliation_matches_company ON bank_reconciliation_matches';
  EXECUTE format('CREATE POLICY rls_bank_reconciliation_matches_company ON bank_reconciliation_matches USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE bank_reconciliation_matches FORCE ROW LEVEL SECURITY';
END $$;
