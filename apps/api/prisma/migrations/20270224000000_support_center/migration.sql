-- CreateEnum
-- The support enums may already exist on databases where the routing batch (20261221090000) ran first — its tables
-- reference these types, so each creation here tolerates duplicates for fresh replays in either order.
DO $$ BEGIN
  CREATE TYPE "AiUsagePurpose" AS ENUM ('ASSISTANT', 'SUPPORT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "SupportStatus" AS ENUM ('BOT', 'WAITING_HUMAN', 'HUMAN', 'PENDING_CUSTOMER', 'RESOLVED', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "SupportSender" AS ENUM ('USER', 'BOT', 'AGENT', 'SYSTEM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "SupportPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateEnum
CREATE TYPE "SupportPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- AlterEnum
ALTER TYPE "PlatformNotificationCategory" ADD VALUE 'SUPPORT';

-- AlterTable
ALTER TABLE "ai_usage_logs" ADD COLUMN     "purpose" "AiUsagePurpose" NOT NULL DEFAULT 'ASSISTANT';

-- CreateTable
CREATE TABLE "support_conversations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "SupportStatus" NOT NULL DEFAULT 'BOT',
    "priority" "SupportPriority" NOT NULL DEFAULT 'NORMAL',
    "category" VARCHAR(40),
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assignee_id" UUID,
    "subject" VARCHAR(160),
    "version" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "waiting_since" TIMESTAMPTZ(6),
    "first_response_due_at" TIMESTAMPTZ(6),
    "first_human_response_at" TIMESTAMPTZ(6),
    "pending_since" TIMESTAMPTZ(6),
    "paused_ms" INTEGER NOT NULL DEFAULT 0,
    "ever_human" BOOLEAN NOT NULL DEFAULT false,
    "resolved_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "resolution_category" VARCHAR(40),
    "rating" SMALLINT,
    "rating_comment" VARCHAR(500),
    "overdue_notified_at" TIMESTAMPTZ(6),
    "purged_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sender" "SupportSender" NOT NULL,
    "author_id" UUID,
    "body" TEXT NOT NULL,
    "client_key" VARCHAR(64),
    "citations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_notes" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_events" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type" VARCHAR(48) NOT NULL,
    "actor_id" UUID,
    "data" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "support_conversations_status_priority_last_message_at_idx" ON "support_conversations"("status", "priority", "last_message_at");

-- CreateIndex
CREATE INDEX "support_conversations_company_id_created_at_idx" ON "support_conversations"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "support_conversations_assignee_id_status_idx" ON "support_conversations"("assignee_id", "status");

-- CreateIndex
CREATE INDEX "support_conversations_user_id_created_at_idx" ON "support_conversations"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "support_messages_conversation_id_created_at_idx" ON "support_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "support_messages_conversation_id_client_key_key" ON "support_messages"("conversation_id", "client_key");

-- CreateIndex
CREATE INDEX "support_notes_conversation_id_created_at_idx" ON "support_notes"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "support_events_conversation_id_created_at_idx" ON "support_events"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "support_events_type_created_at_idx" ON "support_events"("type", "created_at");

-- CreateIndex
CREATE INDEX "ai_usage_logs_purpose_created_at_idx" ON "ai_usage_logs"("purpose", "created_at");

-- AddForeignKey
ALTER TABLE "support_conversations" ADD CONSTRAINT "support_conversations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_conversations" ADD CONSTRAINT "support_conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_conversations" ADD CONSTRAINT "support_conversations_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_notes" ADD CONSTRAINT "support_notes_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_events" ADD CONSTRAINT "support_events_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Limits the API also checks.
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_body_check" CHECK (char_length("body") BETWEEN 1 AND 4000);
ALTER TABLE "support_notes" ADD CONSTRAINT "support_notes_body_check" CHECK (char_length("body") BETWEEN 1 AND 4000);
ALTER TABLE "support_conversations" ADD CONSTRAINT "support_conversations_rating_check" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5);

-- Row-level security. Conversations and messages: the company's own rows (the service also limits a customer to
-- their own conversations), or system access (platform admin routes, jobs).
ALTER TABLE "support_conversations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_conversations_company ON "support_conversations"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "support_conversations" FORCE ROW LEVEL SECURITY;

ALTER TABLE "support_messages" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_messages_company ON "support_messages"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "support_messages" FORCE ROW LEVEL SECURITY;

-- Internal notes: system access only. A tenant-scoped query (every customer route) sees no rows at all.
ALTER TABLE "support_notes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_notes_system ON "support_notes"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "support_notes" FORCE ROW LEVEL SECURITY;

-- The event timeline: written by customer actions (their own company) and admin or job actions (system access), and
-- readable in the same scope (an INSERT ... RETURNING needs the SELECT policy to pass too). Events hold ids, statuses and
-- reasons, never message or note text; customer endpoints never return them. Append-only: no UPDATE or DELETE policy.
ALTER TABLE "support_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_events_read ON "support_events" FOR SELECT
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
CREATE POLICY rls_support_events_insert ON "support_events" FOR INSERT
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "support_events" FORCE ROW LEVEL SECURITY;

-- Rollback: DROP TABLE support_events, support_notes, support_messages, support_conversations; DROP TYPE
-- "SupportPriority", "SupportSender", "SupportStatus"; ALTER TABLE ai_usage_logs DROP COLUMN purpose; DROP TYPE
-- "AiUsagePurpose". The SUPPORT value stays on "PlatformNotificationCategory" (Postgres cannot drop an enum value);
-- it is unused once the code is rolled back.
