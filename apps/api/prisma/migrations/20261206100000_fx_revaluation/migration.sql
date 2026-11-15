-- Exchange rate revaluation (accounting roadmap slice 6.2): open foreign-currency invoices and bills restated at the
-- rate on a date, the unrealized exchange gain or loss posted that day and reversed the next.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'FxRevaluationStatus') THEN
    CREATE TYPE "FxRevaluationStatus" AS ENUM ('POSTED', 'CANCELLED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "fx_revaluations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "revaluation_date" DATE NOT NULL,
    "status" "FxRevaluationStatus" NOT NULL DEFAULT 'POSTED',
    "voucher_id" UUID,
    "reversal_voucher_id" UUID,
    "total_gain" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_loss" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "remarks" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" VARCHAR(500),
    CONSTRAINT "fx_revaluations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fx_revaluations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "fx_revaluations_company_id_revaluation_date_idx" ON "fx_revaluations"("company_id", "revaluation_date");

CREATE TABLE IF NOT EXISTS "fx_revaluation_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "revaluation_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "document_type" "PaymentAllocationDocType" NOT NULL,
    "document_id" UUID NOT NULL,
    "document_number" TEXT NOT NULL,
    "party_type" "GlPartyType" NOT NULL,
    "party_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "currency" TEXT NOT NULL,
    "open_amount" DECIMAL(16,2) NOT NULL,
    "document_rate" DECIMAL(18,8) NOT NULL,
    "closing_rate" DECIMAL(18,8) NOT NULL,
    "carrying_value" DECIMAL(16,2) NOT NULL,
    "revalued_value" DECIMAL(16,2) NOT NULL,
    "difference" DECIMAL(16,2) NOT NULL,
    CONSTRAINT "fx_revaluation_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fx_revaluation_lines_revaluation_id_fkey" FOREIGN KEY ("revaluation_id") REFERENCES "fx_revaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "fx_revaluation_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "fx_revaluation_lines_revaluation_id_idx" ON "fx_revaluation_lines"("revaluation_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fx_revaluations', 'fx_revaluation_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
