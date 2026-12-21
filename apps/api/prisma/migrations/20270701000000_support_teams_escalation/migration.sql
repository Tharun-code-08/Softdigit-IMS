-- Support routing and escalation tickets. Additive only: three new tables and one nullable column on
-- support_conversations, nothing else changes.
--
-- support_teams: the support departments (billing, technical, product, account) escalations are routed to.
-- support_routing_rules: who gets which escalation, editable by admins without a deploy.
-- support_escalations: one ticket per hand-over, with the escalation context packet (summary, environment, tool trace).

-- The routing batch may replay before the support_center batch on a fresh database, and its tables reference the
-- shared support enums: create them here when missing, and let support_center's own creation tolerate duplicates.
DO $$ BEGIN
  CREATE TYPE "SupportStatus" AS ENUM ('BOT', 'WAITING_HUMAN', 'HUMAN', 'PENDING_CUSTOMER', 'RESOLVED', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "SupportSender" AS ENUM ('USER', 'BOT', 'AGENT', 'SYSTEM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "SupportPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The migration seeds platform tables whose policies are system-only: give this migration's own session the same
-- flag the runtime uses, then revoke it (the deploy user's session is not otherwise unscoped).
SELECT set_config('app.allow_unscoped_access', 'true', false);

-- CreateTable
CREATE TABLE "support_teams" (
    "id" UUID NOT NULL,
    "key" VARCHAR(24) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(200),
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_routing_rules" (
    "id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 100,
    "match_category" VARCHAR(40),
    "match_keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "priority_floor" "SupportPriority",
    "team_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_routing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_escalations" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "team_id" UUID,
    "category" VARCHAR(40),
    "priority" "SupportPriority" NOT NULL DEFAULT 'NORMAL',
    "reason" VARCHAR(300) NOT NULL,
    "summary" VARCHAR(2000),
    "environment" JSONB,
    "tool_trace" JSONB,
    "articles_cited" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "open_questions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_teams_key_key" ON "support_teams"("key");

-- CreateIndex
CREATE UNIQUE INDEX "support_escalations_seq_key" ON "support_escalations"("seq");

-- CreateIndex
CREATE INDEX "support_routing_rules_sort_order_idx" ON "support_routing_rules"("sort_order");

-- CreateIndex
CREATE INDEX "support_routing_rules_team_id_idx" ON "support_routing_rules"("team_id");

-- CreateIndex
CREATE INDEX "support_escalations_conversation_id_created_at_idx" ON "support_escalations"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "support_escalations_company_id_created_at_idx" ON "support_escalations"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "support_escalations_team_id_resolved_at_idx" ON "support_escalations"("team_id", "resolved_at");

-- The team an escalation is routed to, on the conversation itself (the inbox filters by it). Added before the index
-- and foreign key below use it.
ALTER TABLE "support_conversations" ADD COLUMN "team_id" UUID;

-- CreateIndex (the column above is added in this migration)
CREATE INDEX "support_conversations_team_id_status_idx" ON "support_conversations"("team_id", "status");

-- A team key is a machine word; the key column is also the stable reference the seeded rules use.
ALTER TABLE "support_teams" ADD CONSTRAINT "support_teams_key_check" CHECK ("key" ~ '^[a-z][a-z0-9-]*$');
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 300);

-- AddForeignKey
ALTER TABLE "support_routing_rules" ADD CONSTRAINT "support_routing_rules_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "support_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "support_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_conversations" ADD CONSTRAINT "support_conversations_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "support_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The customer's environment and the tool trace hold the customer's own identifiers (an order number, a SKU); the same
-- visibility as the conversation itself.
ALTER TABLE "support_escalations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_escalations_company ON "support_escalations"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "support_escalations" FORCE ROW LEVEL SECURITY;

-- Teams and routing rules are platform-level (no company column): system access only, like support_notes. Tenant
-- queries see no rows at all; the customer-facing team name is read through the routing service's cached system read.
ALTER TABLE "support_teams" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_teams_system ON "support_teams"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "support_teams" FORCE ROW LEVEL SECURITY;

ALTER TABLE "support_routing_rules" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_routing_rules_system ON "support_routing_rules"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "support_routing_rules" FORCE ROW LEVEL SECURITY;

-- Seed defaults, idempotently (ON CONFLICT; a re-run or an existing database both end in the same state). Fixed ids so
-- the rules can name their teams and re-runs keep the same rows.
INSERT INTO "support_teams" ("id", "key", "name", "description", "is_default", "sort_order", "is_active", "updated_at") VALUES
  ('1f2a2001-0000-4000-8000-000000000101', 'billing',   'Billing support',    'Payments, subscriptions, GST invoices and refunds', false, 10, true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000102', 'technical', 'Technical support',  'Bugs, API failures, errors and suspected defects',  false, 20, true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000103', 'product',   'Product support',    'Using purchase orders, goods receipts, stock, sales and reports', true, 30, true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000104', 'account',   'Account support',    'Access, roles, permissions and workspace configuration', false, 40, true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE
  SET "name" = EXCLUDED."name", "description" = EXCLUDED."description", "sort_order" = EXCLUDED."sort_order", "updated_at" = CURRENT_TIMESTAMP;

-- Who gets what, lowest first and first match wins. Security reports route before everything else; the keywords are
-- matched against the escalation reason, case-insensitively.
INSERT INTO "support_routing_rules" ("id", "sort_order", "match_category", "match_keywords", "priority_floor", "team_id", "is_active", "updated_at") VALUES
  ('1f2a2001-0000-4000-8000-000000000201', 105, NULL, ARRAY['security','data breach','data leak','unauthorized access','hacked'], 'URGENT', '1f2a2001-0000-4000-8000-000000000102', true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000202', 110, NULL, ARRAY['refund','chargeback','dispute','payment failed','payment failure','double charged','invoice wrong','gst'], 'HIGH', '1f2a2001-0000-4000-8000-000000000101', true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000203', 120, 'billing', ARRAY[]::TEXT[], NULL, '1f2a2001-0000-4000-8000-000000000101', true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000204', 130, 'bug', ARRAY[]::TEXT[], NULL, '1f2a2001-0000-4000-8000-000000000102', true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000205', 140, 'account', ARRAY[]::TEXT[], NULL, '1f2a2001-0000-4000-8000-000000000104', true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000206', 150, 'how-to', ARRAY[]::TEXT[], NULL, '1f2a2001-0000-4000-8000-000000000103', true, CURRENT_TIMESTAMP),
  ('1f2a2001-0000-4000-8000-000000000207', 160, NULL, ARRAY[]::TEXT[], NULL, '1f2a2001-0000-4000-8000-000000000103', true, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Rollback: DELETE FROM support_routing_rules; DELETE FROM support_escalations; ALTER TABLE support_conversations DROP
-- COLUMN team_id; DROP TABLE support_routing_rules, support_escalations, support_teams; -- the seeded rules and teams.
-- Nothing else in the schema or the code depends on the tables being present with rows.

-- The seed's unscoped flag is revoked: the deploy session ends scoped as it began.
SELECT set_config('app.allow_unscoped_access', 'false', false);
