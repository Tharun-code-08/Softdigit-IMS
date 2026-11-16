-- Share register (accounting roadmap slice 7.3): the classes of share a company has, its shareholders (the register of
-- members), and every issue, transfer and buy-back of shares. Holdings are worked out from the entries, which are
-- history: never edited or deleted, only reversed by another entry.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ShareClass') THEN
    CREATE TYPE "ShareClass" AS ENUM ('EQUITY', 'PREFERENCE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ShareholderKind') THEN
    CREATE TYPE "ShareholderKind" AS ENUM ('INDIVIDUAL', 'COMPANY', 'OTHER');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ShareEntryKind') THEN
    CREATE TYPE "ShareEntryKind" AS ENUM ('ISSUE', 'TRANSFER', 'BUYBACK');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "share_types" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "share_class" "ShareClass" NOT NULL DEFAULT 'EQUITY',
    "face_value" DECIMAL(14,2) NOT NULL,
    "authorised_shares" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "share_types_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "share_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "share_types_company_id_name_key" ON "share_types"("company_id", "name");

CREATE TABLE IF NOT EXISTS "shareholders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "folio_number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ShareholderKind" NOT NULL DEFAULT 'INDIVIDUAL',
    "pan" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "remarks" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "shareholders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shareholders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "shareholders_company_id_folio_number_key" ON "shareholders"("company_id", "folio_number");

CREATE TABLE IF NOT EXISTS "share_transfers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "entry_number" INTEGER NOT NULL,
    "kind" "ShareEntryKind" NOT NULL,
    "transfer_date" DATE NOT NULL,
    "share_type_id" UUID NOT NULL,
    "from_shareholder_id" UUID,
    "to_shareholder_id" UUID,
    "shares" INTEGER NOT NULL,
    "price_per_share" DECIMAL(14,4),
    "amount" DECIMAL(16,2),
    "certificate_number" TEXT,
    "distinctive_from" INTEGER,
    "distinctive_to" INTEGER,
    "remarks" TEXT,
    "reverses_id" UUID,
    "account_id" UUID,
    "premium_account_id" UUID,
    "voucher_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "share_transfers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "share_transfers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "share_transfers_share_type_id_fkey" FOREIGN KEY ("share_type_id") REFERENCES "share_types"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "share_transfers_from_shareholder_id_fkey" FOREIGN KEY ("from_shareholder_id") REFERENCES "shareholders"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "share_transfers_to_shareholder_id_fkey" FOREIGN KEY ("to_shareholder_id") REFERENCES "shareholders"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "share_transfers_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "share_transfers"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "share_transfers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "share_transfers_premium_account_id_fkey" FOREIGN KEY ("premium_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "share_transfers_company_id_entry_number_key" ON "share_transfers"("company_id", "entry_number");
-- An entry is reversed once.
CREATE UNIQUE INDEX IF NOT EXISTS "share_transfers_reverses_id_key" ON "share_transfers"("reverses_id");
CREATE INDEX IF NOT EXISTS "share_transfers_company_id_transfer_date_idx" ON "share_transfers"("company_id", "transfer_date");
CREATE INDEX IF NOT EXISTS "share_transfers_share_type_id_idx" ON "share_transfers"("share_type_id");
CREATE INDEX IF NOT EXISTS "share_transfers_from_shareholder_id_idx" ON "share_transfers"("from_shareholder_id");
CREATE INDEX IF NOT EXISTS "share_transfers_to_shareholder_id_idx" ON "share_transfers"("to_shareholder_id");

-- The register's entries are history: changed or removed only as the cascade from deleting the company (inside the
-- RI trigger, so pg_trigger_depth() > 1). A wrong entry is undone by a reversing entry.
CREATE OR REPLACE FUNCTION share_transfers_immutable() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'ACCOUNTING_LEDGER_IMMUTABLE: share register entries cannot be changed or deleted; reverse the entry instead'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS share_transfers_immutable ON share_transfers;
CREATE TRIGGER share_transfers_immutable BEFORE UPDATE OR DELETE ON share_transfers
  FOR EACH ROW EXECUTE FUNCTION share_transfers_immutable();

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['share_types', 'shareholders', 'share_transfers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
