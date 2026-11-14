-- Accounting roadmap slice 2.7: monthly balance snapshots for the financial
-- statements. A snapshot row sums a company's ledger lines per account, shop and
-- month up to a watermark sequence; reports add
-- the lines above the watermark, so they stay exact for back-dated postings.
-- (The watermark lives in gl_snapshot_watermarks.)
-- Snapshots are rebuilt under the exclusive books lock, which waits for every
-- posting in flight, so no line at or below the watermark can commit later.

CREATE TABLE IF NOT EXISTS "gl_balance_snapshots" (
  "id"         UUID          NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID          NOT NULL,
  "account_id" UUID          NOT NULL,
  "shop_id"    UUID,
  "month"      DATE          NOT NULL,
  "debit"      DECIMAL(18,2) NOT NULL DEFAULT 0,
  "credit"     DECIMAL(18,2) NOT NULL DEFAULT 0,
  CONSTRAINT "gl_balance_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "gl_balance_snapshots_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "gl_balance_snapshots_company_id_month_idx" ON "gl_balance_snapshots"("company_id", "month");

-- Lines above the watermark are read by sequence.
CREATE INDEX IF NOT EXISTS "gl_entries_company_id_seq_idx" ON "gl_entries"("company_id", "seq");

-- The watermark: snapshots cover every ledger line with seq up to through_seq.
CREATE TABLE IF NOT EXISTS "gl_snapshot_watermarks" (
  "company_id"  UUID          NOT NULL,
  "through_seq" BIGINT        NOT NULL DEFAULT 0,
  "built_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "gl_snapshot_watermarks_pkey" PRIMARY KEY ("company_id"),
  CONSTRAINT "gl_snapshot_watermarks_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gl_balance_snapshots', 'gl_snapshot_watermarks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
