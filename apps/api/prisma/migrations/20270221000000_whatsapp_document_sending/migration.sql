-- WhatsApp for customers, slice 2: message templates in each workspace's own WhatsApp
-- Business account, and the outbox of documents sent on its number.
-- Backup: none needed (two new tables).
-- Rollback:
--   DROP TABLE IF EXISTS document_whatsapp_outbox;
--   DROP TABLE IF EXISTS whatsapp_message_templates;

CREATE TABLE IF NOT EXISTS "whatsapp_message_templates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "waba_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "meta_template_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rejected_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_message_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_message_templates_company_id_waba_id_kind_key"
  ON "whatsapp_message_templates"("company_id", "waba_id", "kind");

CREATE TABLE IF NOT EXISTS "document_whatsapp_outbox" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "document_number" TEXT NOT NULL,
    "recipient" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "trigger" TEXT NOT NULL DEFAULT 'AUTO',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "provider_message_id" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "document_whatsapp_outbox_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "document_whatsapp_outbox_entity_type_entity_id_created_at_idx"
  ON "document_whatsapp_outbox"("entity_type", "entity_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "document_whatsapp_outbox_provider_message_id_idx" ON "document_whatsapp_outbox"("provider_message_id");
CREATE INDEX IF NOT EXISTS "document_whatsapp_outbox_company_id_created_at_idx" ON "document_whatsapp_outbox"("company_id", "created_at");
-- A document is sent automatically once (a retried create or a second trigger does not send it again).
CREATE UNIQUE INDEX IF NOT EXISTS "document_whatsapp_outbox_one_auto_per_document"
  ON "document_whatsapp_outbox"("company_id", "entity_type", "entity_id") WHERE "trigger" = 'AUTO';

DO $$ BEGIN
  ALTER TABLE "whatsapp_message_templates" ADD CONSTRAINT "whatsapp_message_templates_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "document_whatsapp_outbox" ADD CONSTRAINT "document_whatsapp_outbox_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Row-level security like the other tenant tables.
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['whatsapp_message_templates', 'document_whatsapp_outbox'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
