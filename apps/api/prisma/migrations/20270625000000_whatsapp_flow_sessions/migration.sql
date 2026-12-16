-- WhatsApp forms (Flows) sent to linked people: one row per form waiting for its answer. Additive only: a new enum and
-- a new table, nothing existing changes. The Flow token is kept only as a hash (token_hash).

-- CreateEnum
CREATE TYPE "WhatsAppFlowSessionStatus" AS ENUM ('OPEN', 'SUBMITTED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "whatsapp_flow_sessions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "user_channel_link_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "flow_key" VARCHAR(40) NOT NULL,
    "token_hash" TEXT NOT NULL,
    "status" "WhatsAppFlowSessionStatus" NOT NULL DEFAULT 'OPEN',
    "context" JSONB,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "submitted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_flow_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_flow_sessions_token_hash_key" ON "whatsapp_flow_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "whatsapp_flow_sessions_status_expires_at_idx" ON "whatsapp_flow_sessions"("status", "expires_at");

-- CreateIndex
CREATE INDEX "whatsapp_flow_sessions_user_channel_link_id_flow_key_status_idx" ON "whatsapp_flow_sessions"("user_channel_link_id", "flow_key", "status");

-- CreateIndex
CREATE INDEX "whatsapp_flow_sessions_company_id_created_at_idx" ON "whatsapp_flow_sessions"("company_id", "created_at");

-- AddForeignKey
ALTER TABLE "whatsapp_flow_sessions" ADD CONSTRAINT "whatsapp_flow_sessions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_flow_sessions" ADD CONSTRAINT "whatsapp_flow_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_flow_sessions" ADD CONSTRAINT "whatsapp_flow_sessions_user_channel_link_id_fkey" FOREIGN KEY ("user_channel_link_id") REFERENCES "user_channel_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_flow_sessions" ADD CONSTRAINT "whatsapp_flow_sessions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Tenant isolation, in the same fail-closed form as the other company tables (20261105120000_rls_company_tables): a row is
-- visible or writable only inside its own company's context, or with explicit unscoped (system) access. The WhatsApp webhook
-- finds a form's company from the token, so it runs with system access.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  ALTER TABLE whatsapp_flow_sessions ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_whatsapp_flow_sessions_company ON whatsapp_flow_sessions;
  EXECUTE format('CREATE POLICY rls_whatsapp_flow_sessions_company ON whatsapp_flow_sessions USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE whatsapp_flow_sessions FORCE ROW LEVEL SECURITY;
END $$;
