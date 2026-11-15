-- Company bank accounts and bank statement imports (accounting roadmap slice 5.1).
--
-- A bank account carries the bank's details for one bank ledger in the chart. Statements (CSV or Excel) are imported
-- into bank transactions, each keyed so that an overlapping statement adds only what is new; reconciling them against
-- the books comes in slice 5.2.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankAccountKind') THEN
    CREATE TYPE "BankAccountKind" AS ENUM ('CURRENT', 'SAVINGS', 'OVERDRAFT', 'CASH_CREDIT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankTransactionStatus') THEN
    CREATE TYPE "BankTransactionStatus" AS ENUM ('UNRECONCILED', 'RECONCILED', 'IGNORED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "company_bank_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gl_account_id" UUID NOT NULL,
    "shop_id" UUID,
    "bank_name" TEXT NOT NULL,
    "branch" TEXT,
    "account_holder" TEXT,
    "account_number" TEXT NOT NULL,
    "ifsc" TEXT,
    "swift" TEXT,
    "kind" "BankAccountKind" NOT NULL DEFAULT 'CURRENT',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "company_bank_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_bank_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "company_bank_accounts_gl_account_id_fkey" FOREIGN KEY ("gl_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "company_bank_accounts_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "company_bank_accounts_gl_account_id_key" ON "company_bank_accounts"("gl_account_id");
CREATE UNIQUE INDEX IF NOT EXISTS "company_bank_accounts_company_id_account_number_key" ON "company_bank_accounts"("company_id", "account_number");

CREATE TABLE IF NOT EXISTS "bank_statement_imports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_hash" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "sheet" TEXT,
    "header_row" INTEGER NOT NULL,
    "mapping" JSONB NOT NULL,
    "date_order" TEXT NOT NULL,
    "from_date" DATE,
    "to_date" DATE,
    "row_count" INTEGER NOT NULL,
    "imported_count" INTEGER NOT NULL,
    "duplicate_count" INTEGER NOT NULL,
    "skipped_count" INTEGER NOT NULL,
    "closing_balance" DECIMAL(16,2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "bank_statement_imports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_statement_imports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_statement_imports_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "company_bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "bank_statement_imports_company_id_bank_account_id_created_a_idx" ON "bank_statement_imports"("company_id", "bank_account_id", "created_at");

CREATE TABLE IF NOT EXISTS "bank_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "import_id" UUID,
    "txn_date" DATE NOT NULL,
    "value_date" DATE,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "deposit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "withdrawal" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "balance" DECIMAL(16,2),
    "dedupe_key" TEXT NOT NULL,
    "status" "BankTransactionStatus" NOT NULL DEFAULT 'UNRECONCILED',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "bank_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_transactions_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "company_bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_transactions_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "bank_statement_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "bank_transactions_bank_account_id_dedupe_key_key" ON "bank_transactions"("bank_account_id", "dedupe_key");
CREATE INDEX IF NOT EXISTS "bank_transactions_company_id_bank_account_id_txn_date_idx" ON "bank_transactions"("company_id", "bank_account_id", "txn_date");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_bank_accounts', 'bank_statement_imports', 'bank_transactions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
