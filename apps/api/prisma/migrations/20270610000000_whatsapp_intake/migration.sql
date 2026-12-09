-- WhatsApp Document Engine: a photo of a purchase bill, payment receipt or visiting card sent on WhatsApp is read,
-- checked and, once a person confirms, applied through the existing services. These tables hold the settings, the
-- numbers allowed to send, each sender's conversation state (and 24-hour window), the inbound messages taken (so a
-- webhook retry is dropped), the documents with every status change, and the bill names learned as products.
-- Every table belongs to one company and is fenced by row-level security like the rest of the schema.
-- CreateEnum
CREATE TYPE "WhatsAppIntakeDocType" AS ENUM ('PURCHASE_BILL', 'SALES_BILL', 'PAYMENT_RECEIPT', 'RETURN', 'VISITING_CARD', 'STOCK_COUNT');

-- CreateEnum
CREATE TYPE "WhatsAppIntakeStatus" AS ENUM ('RECEIVED', 'CLASSIFIED', 'EXTRACTED', 'VALIDATED', 'AWAITING_CONFIRMATION', 'NEEDS_REVIEW', 'APPLYING', 'APPLIED', 'REJECTED', 'FAILED');

-- CreateEnum
CREATE TYPE "WhatsAppIntakeSenderKind" AS ENUM ('STAFF', 'CUSTOMER');

-- CreateTable
CREATE TABLE "whatsapp_intake_settings" (
    "company_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "allow_customers" BOOLEAN NOT NULL DEFAULT false,
    "auto_confirm_types" "WhatsAppIntakeDocType"[] DEFAULT ARRAY[]::"WhatsAppIntakeDocType"[],
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_intake_settings_pkey" PRIMARY KEY ("company_id")
);

-- CreateTable
CREATE TABLE "whatsapp_intake_senders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "phone_number" VARCHAR(20) NOT NULL,
    "kind" "WhatsAppIntakeSenderKind" NOT NULL,
    "user_id" UUID,
    "customer_id" UUID,
    "label" VARCHAR(120),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_intake_senders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_intake_sessions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel_key" VARCHAR(64) NOT NULL,
    "phone_number" VARCHAR(20) NOT NULL,
    "pending_doc_type" "WhatsAppIntakeDocType",
    "pending_document_id" UUID,
    "last_inbound_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_intake_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_intake_messages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "wa_message_id" VARCHAR(128) NOT NULL,
    "channel_key" VARCHAR(64) NOT NULL,
    "phone_number" VARCHAR(20) NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_intake_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_intake_documents" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "wa_message_id" VARCHAR(128) NOT NULL,
    "channel_key" VARCHAR(64) NOT NULL,
    "phone_number" VARCHAR(20) NOT NULL,
    "sender_kind" "WhatsAppIntakeSenderKind" NOT NULL,
    "sender_user_id" UUID,
    "sender_customer_id" UUID,
    "doc_type" "WhatsAppIntakeDocType",
    "status" "WhatsAppIntakeStatus" NOT NULL DEFAULT 'RECEIVED',
    "media_key" TEXT NOT NULL,
    "media_mime" VARCHAR(80) NOT NULL,
    "media_bytes" INTEGER NOT NULL,
    "caption" VARCHAR(1000),
    "extracted" JSONB,
    "corrected" JSONB,
    "matches" JSONB,
    "validation" JSONB,
    "confidence" DECIMAL(5,4),
    "summary" VARCHAR(2000),
    "applied_refs" JSONB,
    "error" VARCHAR(1000),
    "confirmed_by_id" UUID,
    "confirmed_via" VARCHAR(20),
    "confirmed_at" TIMESTAMPTZ(6),
    "rejected_reason" VARCHAR(500),
    "ai_model" VARCHAR(100),
    "ai_input_tokens" INTEGER NOT NULL DEFAULT 0,
    "ai_output_tokens" INTEGER NOT NULL DEFAULT 0,
    "ai_cost_micros" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_intake_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_intake_events" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "from_status" "WhatsAppIntakeStatus",
    "to_status" "WhatsAppIntakeStatus" NOT NULL,
    "actor_user_id" UUID,
    "note" VARCHAR(1000),
    "data" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_intake_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_intake_product_aliases" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "supplier_key" VARCHAR(64) NOT NULL DEFAULT '',
    "alias_key" VARCHAR(200) NOT NULL,
    "product_id" UUID NOT NULL,
    "uses" INTEGER NOT NULL DEFAULT 1,
    "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_intake_product_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "whatsapp_intake_senders_phone_number_idx" ON "whatsapp_intake_senders"("phone_number");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_intake_senders_company_id_phone_number_key" ON "whatsapp_intake_senders"("company_id", "phone_number");

-- CreateIndex
CREATE INDEX "whatsapp_intake_sessions_company_id_idx" ON "whatsapp_intake_sessions"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_intake_sessions_channel_key_phone_number_key" ON "whatsapp_intake_sessions"("channel_key", "phone_number");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_intake_messages_wa_message_id_key" ON "whatsapp_intake_messages"("wa_message_id");

-- CreateIndex
CREATE INDEX "whatsapp_intake_messages_company_id_phone_number_created_at_idx" ON "whatsapp_intake_messages"("company_id", "phone_number", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_intake_documents_wa_message_id_key" ON "whatsapp_intake_documents"("wa_message_id");

-- CreateIndex
CREATE INDEX "whatsapp_intake_documents_company_id_status_created_at_idx" ON "whatsapp_intake_documents"("company_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_intake_documents_company_id_created_at_idx" ON "whatsapp_intake_documents"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_intake_events_document_id_created_at_idx" ON "whatsapp_intake_events"("document_id", "created_at");

-- CreateIndex
CREATE INDEX "whatsapp_intake_events_company_id_idx" ON "whatsapp_intake_events"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_intake_product_aliases_company_id_supplier_key_ali_key" ON "whatsapp_intake_product_aliases"("company_id", "supplier_key", "alias_key");

-- AddForeignKey
ALTER TABLE "whatsapp_intake_settings" ADD CONSTRAINT "whatsapp_intake_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_senders" ADD CONSTRAINT "whatsapp_intake_senders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_sessions" ADD CONSTRAINT "whatsapp_intake_sessions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_messages" ADD CONSTRAINT "whatsapp_intake_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_documents" ADD CONSTRAINT "whatsapp_intake_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_events" ADD CONSTRAINT "whatsapp_intake_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_events" ADD CONSTRAINT "whatsapp_intake_events_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "whatsapp_intake_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_intake_product_aliases" ADD CONSTRAINT "whatsapp_intake_product_aliases_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security: each row is visible to its own company only (or to system access).
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'whatsapp_intake_settings', 'whatsapp_intake_senders', 'whatsapp_intake_sessions', 'whatsapp_intake_messages',
    'whatsapp_intake_documents', 'whatsapp_intake_events', 'whatsapp_intake_product_aliases'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
