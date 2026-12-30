-- CRM step 2 (#1092): the team inbox for the company's own WhatsApp number (email joins it later).
-- Rollback: drop the five tables crm_conversations, crm_periods, crm_messages, crm_inbound, crm_quick_replies and the four "Crm..." types.

-- CreateEnum
CREATE TYPE "CrmInboxChannel" AS ENUM ('WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "CrmPeriodState" AS ENUM ('OPEN', 'PENDING', 'RESOLVED');

-- CreateEnum
CREATE TYPE "CrmMessageDirection" AS ENUM ('IN', 'OUT', 'NOTE');

-- CreateEnum
CREATE TYPE "CrmMessageStatus" AS ENUM ('RECEIVED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "crm_conversations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel" "CrmInboxChannel" NOT NULL,
    "account" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "person_id" UUID NOT NULL,
    "profile_name" TEXT,
    "last_inbound_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_periods" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "shop_id" UUID,
    "owner_id" UUID,
    "contact_id" UUID,
    "lead_id" UUID,
    "state" "CrmPeriodState" NOT NULL DEFAULT 'OPEN',
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "waiting_since" TIMESTAMPTZ(6),
    "last_message_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shares_earlier" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "crm_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_messages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "direction" "CrmMessageDirection" NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL DEFAULT '',
    "external_id" TEXT,
    "client_key" TEXT,
    "status" "CrmMessageStatus" NOT NULL,
    "error" TEXT,
    "sent_by_id" UUID,
    "at" TIMESTAMPTZ(6) NOT NULL,
    "media_id" TEXT,
    "media_type" TEXT,
    "file_name" TEXT,
    "storage_key" TEXT,
    "size_bytes" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_inbound" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "account" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "crm_inbound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_quick_replies" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_quick_replies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_conversations_person_id_idx" ON "crm_conversations"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_conversations_company_id_channel_account_address_key" ON "crm_conversations"("company_id", "channel", "account", "address");

-- CreateIndex
CREATE INDEX "crm_periods_company_id_shop_id_state_last_message_at_idx" ON "crm_periods"("company_id", "shop_id", "state", "last_message_at");

-- CreateIndex
CREATE INDEX "crm_periods_company_id_owner_id_state_idx" ON "crm_periods"("company_id", "owner_id", "state");

-- CreateIndex
CREATE INDEX "crm_periods_conversation_id_idx" ON "crm_periods"("conversation_id");

-- CreateIndex
CREATE INDEX "crm_periods_lead_id_idx" ON "crm_periods"("lead_id");

-- CreateIndex
CREATE INDEX "crm_messages_period_id_at_idx" ON "crm_messages"("period_id", "at");

-- CreateIndex
CREATE INDEX "crm_messages_conversation_id_at_idx" ON "crm_messages"("conversation_id", "at");

-- CreateIndex
CREATE UNIQUE INDEX "crm_messages_company_id_external_id_key" ON "crm_messages"("company_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_messages_company_id_client_key_key" ON "crm_messages"("company_id", "client_key");

-- CreateIndex
CREATE INDEX "crm_inbound_processed_at_received_at_idx" ON "crm_inbound"("processed_at", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "crm_inbound_company_id_external_id_key" ON "crm_inbound"("company_id", "external_id");

-- CreateIndex
CREATE INDEX "crm_quick_replies_company_id_idx" ON "crm_quick_replies"("company_id");

-- AddForeignKey
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_conversations" ADD CONSTRAINT "crm_conversations_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "crm_people"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_periods" ADD CONSTRAINT "crm_periods_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_periods" ADD CONSTRAINT "crm_periods_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "crm_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_periods" ADD CONSTRAINT "crm_periods_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_periods" ADD CONSTRAINT "crm_periods_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_periods" ADD CONSTRAINT "crm_periods_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_periods" ADD CONSTRAINT "crm_periods_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_messages" ADD CONSTRAINT "crm_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_messages" ADD CONSTRAINT "crm_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "crm_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_messages" ADD CONSTRAINT "crm_messages_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "crm_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbound" ADD CONSTRAINT "crm_inbound_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_quick_replies" ADD CONSTRAINT "crm_quick_replies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One open period for a conversation: the shop it belongs to now.
CREATE UNIQUE INDEX "crm_periods_current" ON "crm_periods"("conversation_id") WHERE "ended_at" IS NULL;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_conversations', 'crm_periods', 'crm_messages', 'crm_inbound', 'crm_quick_replies'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
