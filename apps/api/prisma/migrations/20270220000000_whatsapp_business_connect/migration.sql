-- WhatsApp for customers, slice 1: a workspace connects its own WhatsApp Business number
-- (Meta Embedded Signup) and chooses which customer documents go out on it.
-- channel_accounts already holds the platform's own number (company_id NULL) and is
-- company-scoped by row-level security (20261105140000_rls_nullable_tenant_tables).
-- Backup: none needed (new nullable columns, one new table).
-- Rollback:
--   DROP TABLE IF EXISTS whatsapp_document_settings;
--   DROP INDEX IF EXISTS channel_accounts_one_active_per_company;
--   ALTER TABLE channel_accounts DROP COLUMN IF EXISTS verified_name, DROP COLUMN IF EXISTS onboarding_mode,
--     DROP COLUMN IF EXISTS registration_pin, DROP COLUMN IF EXISTS last_error,
--     DROP COLUMN IF EXISTS connected_by_id, DROP COLUMN IF EXISTS disconnected_at;

ALTER TABLE "channel_accounts"
  ADD COLUMN IF NOT EXISTS "verified_name" TEXT,
  ADD COLUMN IF NOT EXISTS "onboarding_mode" TEXT,
  ADD COLUMN IF NOT EXISTS "registration_pin" TEXT,
  ADD COLUMN IF NOT EXISTS "last_error" TEXT,
  ADD COLUMN IF NOT EXISTS "connected_by_id" UUID,
  ADD COLUMN IF NOT EXISTS "disconnected_at" TIMESTAMPTZ(6);

-- One connected number per workspace per channel.
CREATE UNIQUE INDEX IF NOT EXISTS "channel_accounts_one_active_per_company"
  ON "channel_accounts"("company_id", "channel") WHERE "status" = 'ACTIVE' AND "company_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "whatsapp_document_settings" (
    "company_id" UUID NOT NULL,
    "document_kinds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_document_settings_pkey" PRIMARY KEY ("company_id")
);

DO $$ BEGIN
  ALTER TABLE "whatsapp_document_settings" ADD CONSTRAINT "whatsapp_document_settings_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "whatsapp_document_settings" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_whatsapp_document_settings_company ON "whatsapp_document_settings";
CREATE POLICY rls_whatsapp_document_settings_company ON "whatsapp_document_settings"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "whatsapp_document_settings" FORCE ROW LEVEL SECURITY;
