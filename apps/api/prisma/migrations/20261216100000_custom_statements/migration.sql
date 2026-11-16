-- Custom financial statements (accounting roadmap slice 8.1c): layouts a company designs itself, row by row: headings,
-- sums of chosen accounts, groups or account types, and formulas over other rows. Run over any range, read from the
-- ledger as the profit and loss (a period's movement) or the balance sheet (the position at its end) reads it.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StatementBasis') THEN
    CREATE TYPE "StatementBasis" AS ENUM ('PERIOD', 'BALANCE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'StatementRowKind') THEN
    CREATE TYPE "StatementRowKind" AS ENUM ('HEADING', 'ACCOUNTS', 'FORMULA');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "financial_statement_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "basis" "StatementBasis" NOT NULL DEFAULT 'PERIOD',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "financial_statement_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "financial_statement_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "financial_statement_templates_company_id_name_key" ON "financial_statement_templates"("company_id", "name");

CREATE TABLE IF NOT EXISTS "financial_statement_rows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "template_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "kind" "StatementRowKind" NOT NULL,
    "label" TEXT NOT NULL,
    "code" TEXT,
    "account_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "account_types" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "credit_positive" BOOLEAN NOT NULL DEFAULT false,
    "formula" TEXT,
    "is_percent" BOOLEAN NOT NULL DEFAULT false,
    "bold" BOOLEAN NOT NULL DEFAULT false,
    "indent" INTEGER NOT NULL DEFAULT 0,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "financial_statement_rows_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "financial_statement_rows_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "financial_statement_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "financial_statement_rows_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "financial_statement_rows_template_id_line_no_key" ON "financial_statement_rows"("template_id", "line_no");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['financial_statement_templates', 'financial_statement_rows'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
