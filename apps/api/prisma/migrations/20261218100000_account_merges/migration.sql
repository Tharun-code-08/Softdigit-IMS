-- Account merge (accounting roadmap slice 8.2c): one ledger account folded into another. The ledger is never rewritten,
-- so the old account's balance moves to the new one by a voucher, everything set up to post to the old account is
-- pointed at the new one, and the old account is frozen and marked as merged.

ALTER TABLE "gl_accounts" ADD COLUMN IF NOT EXISTS "merged_into_id" UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gl_accounts_merged_into_id_fkey') THEN
    ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "account_merges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "source_account_id" UUID NOT NULL,
    "target_account_id" UUID NOT NULL,
    "merge_date" DATE NOT NULL,
    "voucher_id" UUID,
    "moved" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "account_merges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "account_merges_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "account_merges_source_account_id_fkey" FOREIGN KEY ("source_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "account_merges_target_account_id_fkey" FOREIGN KEY ("target_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
-- An account is merged once.
CREATE UNIQUE INDEX IF NOT EXISTS "account_merges_source_account_id_key" ON "account_merges"("source_account_id");
CREATE INDEX IF NOT EXISTS "account_merges_company_id_created_at_idx" ON "account_merges"("company_id", "created_at");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  ALTER TABLE account_merges ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_account_merges_company ON account_merges;
  EXECUTE format('CREATE POLICY rls_account_merges_company ON account_merges USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE account_merges FORCE ROW LEVEL SECURITY;
END $$;
