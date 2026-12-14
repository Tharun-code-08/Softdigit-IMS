-- Control Center "No-reply mail": both email logs say who a message came from and where replies go,
-- the system log says what each message is, and a recipient's history is found quickly.
-- Additive only; row-level security is unchanged (both tables already force it).
-- Rollback:
--   DROP INDEX IF EXISTS system_email_messages_recipient_created_at_idx;
--   DROP INDEX IF EXISTS document_email_outbox_recipient_created_at_idx;
--   DROP INDEX IF EXISTS document_email_outbox_sender_mode_created_at_idx;
--   ALTER TABLE system_email_messages DROP COLUMN IF EXISTS template, DROP COLUMN IF EXISTS from_email,
--     DROP COLUMN IF EXISTS from_name, DROP COLUMN IF EXISTS reply_to;
--   ALTER TABLE document_email_outbox DROP COLUMN IF EXISTS from_email, DROP COLUMN IF EXISTS from_name,
--     DROP COLUMN IF EXISTS reply_to;

-- AlterTable
ALTER TABLE "document_email_outbox" ADD COLUMN     "from_email" TEXT,
ADD COLUMN     "from_name" VARCHAR(200),
ADD COLUMN     "reply_to" TEXT;

-- AlterTable
ALTER TABLE "system_email_messages" ADD COLUMN     "template" VARCHAR(60),
ADD COLUMN     "from_email" TEXT,
ADD COLUMN     "from_name" VARCHAR(200),
ADD COLUMN     "reply_to" TEXT;

-- CreateIndex
CREATE INDEX "document_email_outbox_sender_mode_created_at_idx" ON "document_email_outbox"("sender_mode", "created_at" DESC);

-- A person's history is looked up without regard to letter case (not expressible in the Prisma schema).
CREATE INDEX "system_email_messages_recipient_created_at_idx" ON "system_email_messages"(lower("recipient"), "created_at" DESC);
CREATE INDEX "document_email_outbox_recipient_created_at_idx" ON "document_email_outbox"(lower("recipient"), "created_at" DESC);
