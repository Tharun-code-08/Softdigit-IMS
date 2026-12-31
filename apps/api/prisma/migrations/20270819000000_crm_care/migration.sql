-- CRM step 8 (#1098): what a shop does after a sale. Reminders, feedback, complaints and referrals.
-- Rollback: delete the rows of crm_campaign_recipients without a campaign, set campaign_id NOT NULL again, drop care_item_id, drop the five tables.
CREATE TABLE "crm_care_rules" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT '',
    "days" INTEGER NOT NULL,
    "template_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "active_since" TIMESTAMPTZ(6),
    "stop_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_care_rules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_care_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "rule_id" UUID,
    "kind" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "about" TEXT NOT NULL,
    "about_date" DATE,
    "source_key" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'WAITING',
    "note" TEXT,
    "done_by_id" UUID,
    "done_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_care_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_feedback" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "rating" INTEGER,
    "words" TEXT,
    "answered_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_feedback_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_complaints" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "feedback_id" UUID,
    "text" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "owner_id" UUID,
    "solution" TEXT,
    "solved_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_complaints_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_referrals" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_referrals_pkey" PRIMARY KEY ("id")
);

-- A message after a sale is sent, reported and answered like one of a campaign.
ALTER TABLE "crm_campaign_recipients" ALTER COLUMN "campaign_id" DROP NOT NULL;
ALTER TABLE "crm_campaign_recipients" ADD COLUMN "care_item_id" UUID;
CREATE INDEX "crm_campaign_recipients_care_item_id_idx" ON "crm_campaign_recipients"("care_item_id");

CREATE INDEX "crm_care_rules_company_id_shop_id_idx" ON "crm_care_rules"("company_id", "shop_id");
CREATE INDEX "crm_care_rules_active_idx" ON "crm_care_rules"("active");
CREATE UNIQUE INDEX "crm_care_items_rule_id_source_key_key" ON "crm_care_items"("rule_id", "source_key");
CREATE INDEX "crm_care_items_company_id_shop_id_state_created_at_idx" ON "crm_care_items"("company_id", "shop_id", "state", "created_at");
CREATE INDEX "crm_care_items_customer_id_idx" ON "crm_care_items"("customer_id");
CREATE UNIQUE INDEX "crm_feedback_item_id_key" ON "crm_feedback"("item_id");
CREATE UNIQUE INDEX "crm_feedback_token_hash_key" ON "crm_feedback"("token_hash");
CREATE INDEX "crm_feedback_company_id_shop_id_answered_at_idx" ON "crm_feedback"("company_id", "shop_id", "answered_at");
CREATE UNIQUE INDEX "crm_complaints_feedback_id_key" ON "crm_complaints"("feedback_id");
CREATE INDEX "crm_complaints_company_id_shop_id_state_created_at_idx" ON "crm_complaints"("company_id", "shop_id", "state", "created_at");
CREATE UNIQUE INDEX "crm_referrals_lead_id_key" ON "crm_referrals"("lead_id");
CREATE INDEX "crm_referrals_company_id_customer_id_idx" ON "crm_referrals"("company_id", "customer_id");

ALTER TABLE "crm_care_rules" ADD CONSTRAINT "crm_care_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_care_rules" ADD CONSTRAINT "crm_care_rules_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_care_rules" ADD CONSTRAINT "crm_care_rules_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "crm_wa_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_care_items" ADD CONSTRAINT "crm_care_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_care_items" ADD CONSTRAINT "crm_care_items_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "crm_care_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_care_items" ADD CONSTRAINT "crm_care_items_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_feedback" ADD CONSTRAINT "crm_feedback_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_feedback" ADD CONSTRAINT "crm_feedback_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "crm_care_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_feedback" ADD CONSTRAINT "crm_feedback_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_complaints" ADD CONSTRAINT "crm_complaints_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_complaints" ADD CONSTRAINT "crm_complaints_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_complaints" ADD CONSTRAINT "crm_complaints_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "crm_feedback"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_referrals" ADD CONSTRAINT "crm_referrals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_referrals" ADD CONSTRAINT "crm_referrals_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_referrals" ADD CONSTRAINT "crm_referrals_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_campaign_recipients" ADD CONSTRAINT "crm_campaign_recipients_care_item_id_fkey" FOREIGN KEY ("care_item_id") REFERENCES "crm_care_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_care_rules', 'crm_care_items', 'crm_feedback', 'crm_complaints', 'crm_referrals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
