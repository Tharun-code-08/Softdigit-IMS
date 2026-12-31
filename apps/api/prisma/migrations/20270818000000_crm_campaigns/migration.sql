-- CRM step 8 (#1098): groups of customers that update themselves, and campaigns to them on WhatsApp.
-- Rollback: drop the three tables.
CREATE TABLE "crm_segments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_segments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_campaigns" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "segment_id" UUID,
    "template_id" UUID,
    "window_days" INTEGER NOT NULL DEFAULT 30,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "stop_reason" TEXT,
    "definition" JSONB,
    "rate" DECIMAL(10,4),
    "people" INTEGER,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_campaign_recipients" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "customer_id" UUID,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "note" TEXT,
    "body" TEXT,
    "claimed_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "external_id" TEXT,
    "delivered_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "answered_at" TIMESTAMPTZ(6),
    "stopped_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_campaign_recipients_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "crm_segments_company_id_shop_id_idx" ON "crm_segments"("company_id", "shop_id");
CREATE INDEX "crm_campaigns_company_id_shop_id_created_at_idx" ON "crm_campaigns"("company_id", "shop_id", "created_at");
CREATE INDEX "crm_campaigns_state_idx" ON "crm_campaigns"("state");
CREATE UNIQUE INDEX "crm_campaign_recipients_campaign_id_address_key" ON "crm_campaign_recipients"("campaign_id", "address");
CREATE UNIQUE INDEX "crm_campaign_recipients_company_id_external_id_key" ON "crm_campaign_recipients"("company_id", "external_id");
CREATE INDEX "crm_campaign_recipients_campaign_id_state_idx" ON "crm_campaign_recipients"("campaign_id", "state");
CREATE INDEX "crm_campaign_recipients_company_id_address_sent_at_idx" ON "crm_campaign_recipients"("company_id", "address", "sent_at");
CREATE INDEX "crm_campaign_recipients_company_id_claimed_at_idx" ON "crm_campaign_recipients"("company_id", "claimed_at");
CREATE INDEX "crm_campaign_recipients_customer_id_sent_at_idx" ON "crm_campaign_recipients"("customer_id", "sent_at");

ALTER TABLE "crm_segments" ADD CONSTRAINT "crm_segments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_segments" ADD CONSTRAINT "crm_segments_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "crm_segments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_campaigns" ADD CONSTRAINT "crm_campaigns_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "crm_wa_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_campaign_recipients" ADD CONSTRAINT "crm_campaign_recipients_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_campaign_recipients" ADD CONSTRAINT "crm_campaign_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "crm_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_campaign_recipients" ADD CONSTRAINT "crm_campaign_recipients_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_segments', 'crm_campaigns', 'crm_campaign_recipients'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
