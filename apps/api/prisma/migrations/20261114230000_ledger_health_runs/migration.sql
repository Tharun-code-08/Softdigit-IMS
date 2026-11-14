-- Accounting roadmap slice 2.6b: the nightly (and on-demand) ledger health
-- check records what it found: the ledger balances, and stock, customer and
-- supplier balances agree with the documents.

CREATE TABLE IF NOT EXISTS "ledger_health_runs" (
  "id"         UUID          NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID          NOT NULL,
  "trigger"    TEXT          NOT NULL,
  "status"     TEXT          NOT NULL,
  "checks"     JSONB         NOT NULL,
  "ran_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "ran_by"     UUID,
  CONSTRAINT "ledger_health_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ledger_health_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ledger_health_runs_company_id_ran_at_idx" ON "ledger_health_runs"("company_id", "ran_at");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  ALTER TABLE ledger_health_runs ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_ledger_health_runs_company ON ledger_health_runs;
  EXECUTE format('CREATE POLICY rls_ledger_health_runs_company ON ledger_health_runs USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE ledger_health_runs FORCE ROW LEVEL SECURITY;
END $$;
