-- Mail plan slice 3: what happened to a sent email (delivered, bounced, marked as spam), from
-- the mail provider's event notifications, and each workspace's daily counts, which decide
-- when a workspace that sends to too many bad addresses is paused.
-- Backup: none needed (two enum values, two nullable columns, one new table).
-- Rollback:
--   DROP TABLE IF EXISTS workspace_mail_stats;
--   DROP INDEX IF EXISTS document_email_outbox_provider_message_id_idx;
--   ALTER TABLE document_email_outbox DROP COLUMN IF EXISTS provider_message_id, DROP COLUMN IF EXISTS delivered_at;
--   (The BOUNCED and COMPLAINED enum values stay: Postgres cannot drop enum values.)

-- AlterEnum
ALTER TYPE "DocumentEmailStatus" ADD VALUE IF NOT EXISTS 'BOUNCED';
ALTER TYPE "DocumentEmailStatus" ADD VALUE IF NOT EXISTS 'COMPLAINED';

-- AlterTable: the provider's own id for the message (the one its events carry).
ALTER TABLE "document_email_outbox"
  ADD COLUMN IF NOT EXISTS "provider_message_id" TEXT,
  ADD COLUMN IF NOT EXISTS "delivered_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "document_email_outbox_provider_message_id_idx" ON "document_email_outbox"("provider_message_id");

-- CreateTable
CREATE TABLE IF NOT EXISTS "workspace_mail_stats" (
    "company_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "delivered" INTEGER NOT NULL DEFAULT 0,
    "bounced" INTEGER NOT NULL DEFAULT 0,
    "complained" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_mail_stats_pkey" PRIMARY KEY ("company_id", "day")
);

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "workspace_mail_stats" ADD CONSTRAINT "workspace_mail_stats_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Row-level security, fail-closed like the other tenant tables. The counts are written by
-- the provider's webhook, which runs with system access.
ALTER TABLE "workspace_mail_stats" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_workspace_mail_stats_company ON "workspace_mail_stats";
CREATE POLICY rls_workspace_mail_stats_company ON "workspace_mail_stats"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "workspace_mail_stats" FORCE ROW LEVEL SECURITY;
