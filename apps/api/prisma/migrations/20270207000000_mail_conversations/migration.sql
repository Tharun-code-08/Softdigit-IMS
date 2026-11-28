-- Mail plan slice 4: mail a workspace receives at its Softdigit address, kept as
-- conversations (threads) with their messages and attachments. A reply to a sent document is
-- linked to that document.
-- Backup: none needed (three new tables and one new enum).
-- Rollback:
--   DROP TABLE IF EXISTS mail_attachments;
--   DROP TABLE IF EXISTS mail_messages;
--   DROP TABLE IF EXISTS mail_threads;
--   DROP TYPE IF EXISTS "MailDirection";

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "MailDirection" AS ENUM ('INBOUND', 'OUTBOUND');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "mail_threads" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "counterparty_email" TEXT NOT NULL,
    "counterparty_name" TEXT,
    "outbox_id" UUID,
    "entity_type" TEXT,
    "entity_id" UUID,
    "document_number" TEXT,
    "message_count" INTEGER NOT NULL DEFAULT 0,
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mail_threads_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "mail_messages" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "direction" "MailDirection" NOT NULL,
    "from_email" TEXT NOT NULL,
    "from_name" TEXT,
    "to_emails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cc_emails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "subject" TEXT NOT NULL DEFAULT '',
    "text_body" TEXT,
    "html_body" TEXT,
    "body_truncated" BOOLEAN NOT NULL DEFAULT false,
    "message_id_header" TEXT,
    "in_reply_to" TEXT,
    "provider_message_id" TEXT,
    "raw_object_key" TEXT,
    "auth_results" JSONB,
    "attachment_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_attachments" INTEGER NOT NULL DEFAULT 0,
    "auto_submitted" BOOLEAN NOT NULL DEFAULT false,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "read_at" TIMESTAMPTZ(6),
    "forwarded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mail_messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "mail_attachments" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_id" TEXT,
    "inline" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mail_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "mail_threads_company_id_last_message_at_idx" ON "mail_threads"("company_id", "last_message_at" DESC);
CREATE INDEX IF NOT EXISTS "mail_threads_company_id_counterparty_email_subject_key_idx" ON "mail_threads"("company_id", "counterparty_email", "subject_key");
CREATE INDEX IF NOT EXISTS "mail_threads_company_id_entity_type_entity_id_idx" ON "mail_threads"("company_id", "entity_type", "entity_id");
CREATE INDEX IF NOT EXISTS "mail_threads_outbox_id_idx" ON "mail_threads"("outbox_id");
CREATE INDEX IF NOT EXISTS "mail_messages_thread_id_received_at_idx" ON "mail_messages"("thread_id", "received_at");
CREATE INDEX IF NOT EXISTS "mail_messages_company_id_message_id_header_idx" ON "mail_messages"("company_id", "message_id_header");
-- One copy of a provider message per workspace: a redelivered notification stores nothing twice.
CREATE UNIQUE INDEX IF NOT EXISTS "mail_messages_company_id_provider_message_id_key" ON "mail_messages"("company_id", "provider_message_id");
CREATE INDEX IF NOT EXISTS "mail_attachments_message_id_idx" ON "mail_attachments"("message_id");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "mail_threads" ADD CONSTRAINT "mail_threads_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "mail_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "mail_attachments" ADD CONSTRAINT "mail_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "mail_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "mail_attachments" ADD CONSTRAINT "mail_attachments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Row-level security, fail-closed like the other tenant tables: a workspace reads and writes
-- only its own mail. Incoming mail is stored by a background job running as that workspace.
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_threads', 'mail_messages', 'mail_attachments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
