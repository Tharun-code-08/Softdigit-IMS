-- Year-end closing (accounting roadmap slice 6.3): each closing of a fiscal year, and its reversal on reopening.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PeriodClosingStatus') THEN
    CREATE TYPE "PeriodClosingStatus" AS ENUM ('POSTED', 'REVERSED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "period_closing_vouchers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "fiscal_year_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "closing_account_id" UUID NOT NULL,
    "voucher_id" UUID,
    "net_profit" DECIMAL(16,2) NOT NULL,
    "status" "PeriodClosingStatus" NOT NULL DEFAULT 'POSTED',
    "remarks" VARCHAR(500),
    "closed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by" UUID,
    "reopened_at" TIMESTAMPTZ(6),
    "reopened_by" UUID,
    "reopen_reason" VARCHAR(500),
    "reversal_voucher_id" UUID,
    CONSTRAINT "period_closing_vouchers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "period_closing_vouchers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "period_closing_vouchers_fiscal_year_id_fkey" FOREIGN KEY ("fiscal_year_id") REFERENCES "fiscal_years"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "period_closing_vouchers_closing_account_id_fkey" FOREIGN KEY ("closing_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "period_closing_vouchers_fiscal_year_id_sequence_key" ON "period_closing_vouchers"("fiscal_year_id", "sequence");
CREATE INDEX IF NOT EXISTS "period_closing_vouchers_company_id_idx" ON "period_closing_vouchers"("company_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE period_closing_vouchers ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_period_closing_vouchers_company ON period_closing_vouchers';
  EXECUTE format('CREATE POLICY rls_period_closing_vouchers_company ON period_closing_vouchers USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE period_closing_vouchers FORCE ROW LEVEL SECURITY';
END $$;
