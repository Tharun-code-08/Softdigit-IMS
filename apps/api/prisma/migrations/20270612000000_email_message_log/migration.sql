-- Mail plan 1.2: one log for every email.
--  * document_email_outbox grows to hold all business mail, not only documents with a PDF: the document
--    is optional (entity_id), a message written in full when queued keeps its subject and body, the
--    sender mode, cc/bcc, a failure code, a claim timestamp (a worker sends a row only after claiming
--    it) and an idempotency key (the same key for one workspace gives one email).
--  * system_email_messages records the mail SoftdigitIMS itself sends (codes, invitations, receipts,
--    alerts). Mail with a code or a link keeps no body.
--  * company_email_suppressions: addresses a workspace's own mail bounced to or was reported as spam
--    by; business mail to them is skipped for that workspace only.
-- Both new tables have forced row-level security like email_delivery_log: a workspace sees its own
-- rows, rows with no workspace (platform mail) are for system access only.
-- Backup: take one before deploying; the only change to existing data is DROP NOT NULL on entity_id.
-- Rollback:
--   DROP TABLE IF EXISTS company_email_suppressions;
--   DROP TABLE IF EXISTS system_email_messages;
--   DROP TYPE IF EXISTS "SystemEmailStatus";
--   DROP INDEX IF EXISTS document_email_outbox_company_idempotency_key;
--   DROP INDEX IF EXISTS document_email_outbox_company_id_created_at_idx;
--   ALTER TABLE document_email_outbox DROP COLUMN IF EXISTS sender_mode, DROP COLUMN IF EXISTS cc,
--     DROP COLUMN IF EXISTS bcc, DROP COLUMN IF EXISTS subject, DROP COLUMN IF EXISTS body_text,
--     DROP COLUMN IF EXISTS body_html, DROP COLUMN IF EXISTS failure_code,
--     DROP COLUMN IF EXISTS processing_at, DROP COLUMN IF EXISTS idempotency_key;
--   (entity_id stays nullable: setting NOT NULL again fails once a message without a document exists.)

-- CreateEnum
CREATE TYPE "SystemEmailStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'COMPLAINED', 'SUPPRESSED');

-- AlterTable
ALTER TABLE "document_email_outbox" ADD COLUMN     "bcc" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "body_html" TEXT,
ADD COLUMN     "body_text" TEXT,
ADD COLUMN     "cc" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "failure_code" VARCHAR(30),
ADD COLUMN     "idempotency_key" VARCHAR(200),
ADD COLUMN     "processing_at" TIMESTAMPTZ(6),
ADD COLUMN     "sender_mode" VARCHAR(20),
ADD COLUMN     "subject" TEXT,
ALTER COLUMN "entity_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "system_email_messages" (
    "id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "sensitive" BOOLEAN NOT NULL DEFAULT false,
    "body_html" TEXT,
    "company_id" UUID,
    "status" "SystemEmailStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "failure_code" VARCHAR(30),
    "message_id" TEXT,
    "provider_message_id" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "system_email_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_email_suppressions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "reason" VARCHAR(20) NOT NULL,
    "detail" VARCHAR(300),
    "provider_message_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_email_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "system_email_messages_provider_message_id_idx" ON "system_email_messages"("provider_message_id");

-- CreateIndex
CREATE INDEX "system_email_messages_created_at_idx" ON "system_email_messages"("created_at" DESC);

-- CreateIndex
CREATE INDEX "system_email_messages_status_created_at_idx" ON "system_email_messages"("status", "created_at");

-- CreateIndex
CREATE INDEX "system_email_messages_company_id_created_at_idx" ON "system_email_messages"("company_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "company_email_suppressions_company_id_created_at_idx" ON "company_email_suppressions"("company_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "company_email_suppressions_company_id_email_key" ON "company_email_suppressions"("company_id", "email");

-- CreateIndex
CREATE INDEX "document_email_outbox_company_id_created_at_idx" ON "document_email_outbox"("company_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "document_email_outbox_company_idempotency_key" ON "document_email_outbox"("company_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "system_email_messages" ADD CONSTRAINT "system_email_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_email_suppressions" ADD CONSTRAINT "company_email_suppressions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Fail-closed policies, as for the other company tables (see 20261112220000_email_delivery_log_company_rls).
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  ALTER TABLE system_email_messages ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_system_email_messages_company ON system_email_messages;
  EXECUTE format('CREATE POLICY rls_system_email_messages_company ON system_email_messages USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE system_email_messages FORCE ROW LEVEL SECURITY;

  ALTER TABLE company_email_suppressions ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_company_email_suppressions_company ON company_email_suppressions;
  EXECUTE format('CREATE POLICY rls_company_email_suppressions_company ON company_email_suppressions USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE company_email_suppressions FORCE ROW LEVEL SECURITY;
END $$;
