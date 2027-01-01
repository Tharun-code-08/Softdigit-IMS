-- CRM round 2, step 5 (#1175): the service desk, campaigns to leads and by email with a start time, series, a chat box for
-- the shop's website and help articles.
-- Additive, and a complaint may now be of somebody who is no customer yet. Rollback: older code cannot read such a
-- complaint, a comment on a ticket, the notice of one, or a chat from a website; it refuses a CRM setup with parts it does
-- not know. Copy away what the shop still needs, then take it out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM record_comments WHERE record_type = 'TICKET';
--   DELETE FROM notifications WHERE type = 'CRM_TICKET';
--   DELETE FROM crm_complaints WHERE customer_id IS NULL;
--   DELETE FROM crm_care_rules WHERE kind = 'SOLVED';
--   DELETE FROM crm_conversations WHERE channel = 'WEBSITE';
--   UPDATE crm_campaigns SET state = 'STOPPED', stop_reason = 'Stopped by a rollback' WHERE channel = 'EMAIL' AND state IN ('SCHEDULED', 'RUNNING') OR state = 'SCHEDULED';
--   DELETE FROM crm_segments WHERE definition ? 'of';
--   UPDATE crm_setup_versions SET document = document - 'service' - 'emailOffers'
--     || jsonb_build_object('features', (document->'features') - 'serviceDesk' - 'articles' - 'leadCampaigns' - 'emailCampaigns' - 'series' - 'automationEmails' - 'siteChat')
--     || jsonb_build_object('ownerMay', COALESCE(document->'ownerMay', '[]'::jsonb) - 'service')
--     || jsonb_build_object('staffReports', COALESCE(document->'staffReports', '[]'::jsonb) - 'tickets' - 'ticket_kinds')
--     || jsonb_build_object('dashboardBoxes', COALESCE(document->'dashboardBoxes', '[]'::jsonb) - 'tickets' - 'ticket_kinds')
--     || jsonb_build_object('automations', COALESCE((SELECT jsonb_agg(one) FROM jsonb_array_elements(document->'automations') one WHERE one->'trigger'->>'type' <> 'by_hand' AND one::text NOT LIKE '%"action": "email"%'), '[]'::jsonb))
--     WHERE document ? 'features';
ALTER TYPE "CommentedRecordType" ADD VALUE IF NOT EXISTS 'TICKET';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'CRM_TICKET';
ALTER TYPE "CrmInboxChannel" ADD VALUE IF NOT EXISTS 'WEBSITE';

ALTER TABLE "crm_complaints" ALTER COLUMN "customer_id" DROP NOT NULL;
ALTER TABLE "crm_complaints" ADD COLUMN "contact_id" UUID;
ALTER TABLE "crm_complaints" ADD COLUMN "period_id" UUID;
ALTER TABLE "crm_complaints" ADD COLUMN "number" INTEGER;
ALTER TABLE "crm_complaints" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'COMPLAINT';
ALTER TABLE "crm_complaints" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'NORMAL';
ALTER TABLE "crm_complaints" ADD COLUMN "due_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_complaints" ADD COLUMN "raised_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_complaints" ADD COLUMN "opened_at" TIMESTAMPTZ(6);
ALTER TABLE "crm_complaints" ADD COLUMN "customer_note" TEXT;
-- Those that are there get their numbers in the order they were written down.
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "crm_complaints" c SET "number" = n.number
  FROM (SELECT id, row_number() OVER (PARTITION BY company_id ORDER BY created_at, id) AS number FROM "crm_complaints") n WHERE n.id = c.id;
SELECT set_config('app.allow_unscoped_access', '', false);
CREATE UNIQUE INDEX "crm_complaints_company_id_number_key" ON "crm_complaints"("company_id", "number");
CREATE INDEX "crm_complaints_company_id_state_due_at_idx" ON "crm_complaints"("company_id", "state", "due_at");
CREATE INDEX "crm_complaints_contact_id_idx" ON "crm_complaints"("contact_id");
CREATE INDEX "crm_complaints_period_id_idx" ON "crm_complaints"("period_id");
ALTER TABLE "crm_complaints" ADD CONSTRAINT "crm_complaints_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_complaints" ADD CONSTRAINT "crm_complaints_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "crm_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "crm_campaigns" ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'WHATSAPP';
ALTER TABLE "crm_campaigns" ADD COLUMN "email_template_id" UUID;
ALTER TABLE "crm_campaigns" ADD COLUMN "subject" TEXT;
ALTER TABLE "crm_campaigns" ADD COLUMN "body" TEXT;
ALTER TABLE "crm_campaigns" ADD COLUMN "start_at" TIMESTAMPTZ(6);
CREATE INDEX "crm_campaigns_email_template_id_idx" ON "crm_campaigns"("email_template_id");
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_email_template_id_fkey" FOREIGN KEY ("email_template_id") REFERENCES "crm_email_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_campaign_recipients" ADD COLUMN "lead_id" UUID;
CREATE INDEX "crm_campaign_recipients_lead_id_idx" ON "crm_campaign_recipients"("lead_id");
ALTER TABLE "crm_campaign_recipients" ADD CONSTRAINT "crm_campaign_recipients_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "crm_conversations" ADD COLUMN "visitor_hash" TEXT;
CREATE UNIQUE INDEX "crm_conversations_visitor_hash_key" ON "crm_conversations"("visitor_hash");

CREATE TABLE "crm_site_chats" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "colour" TEXT NOT NULL DEFAULT '#1d4ed8',
    "greeting" TEXT NOT NULL,
    "consent" TEXT NOT NULL,
    "origins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_site_chats_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "crm_articles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_articles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "crm_site_chats_public_key_key" ON "crm_site_chats"("public_key");
CREATE INDEX "crm_site_chats_company_id_idx" ON "crm_site_chats"("company_id");
CREATE INDEX "crm_site_chats_shop_id_idx" ON "crm_site_chats"("shop_id");
CREATE INDEX "crm_articles_company_id_title_idx" ON "crm_articles"("company_id", "title");
ALTER TABLE "crm_site_chats" ADD CONSTRAINT "crm_site_chats_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_site_chats" ADD CONSTRAINT "crm_site_chats_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_articles" ADD CONSTRAINT "crm_articles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_site_chats', 'crm_articles'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%s_company ON %I', t, t);
    EXECUTE format('CREATE POLICY rls_%s_company ON %I USING %s WITH CHECK %s', t, t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
