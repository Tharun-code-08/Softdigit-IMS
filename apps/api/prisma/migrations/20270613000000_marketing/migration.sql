-- Mail plan 3.1: news-and-offers campaigns sent from the Control Center.

-- The choice to receive them, per person, with when and where it was made.
ALTER TABLE "users" ADD COLUMN "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "marketing_opt_in_at" TIMESTAMPTZ(6);
ALTER TABLE "users" ADD COLUMN "marketing_opt_in_source" VARCHAR(30);

-- The sign-up box that said "tips and offers" is copied once: a person's latest consent decides, and
-- someone who later switched product tips off (their own choice) is not signed up for offers.
-- `users` has forced row-level security, so the copy runs with explicit unscoped access, as earlier backfills did.
SELECT set_config('app.allow_unscoped_access', 'true', false);
UPDATE "users" u
SET "marketing_opt_in" = true,
    "marketing_opt_in_at" = c."accepted_at",
    "marketing_opt_in_source" = 'signup'
FROM (
  SELECT DISTINCT ON ("user_id") "user_id", "marketing_opt_in", "accepted_at"
  FROM "user_consents"
  ORDER BY "user_id", "accepted_at" DESC
) c
WHERE c."user_id" = u."id"
  AND c."marketing_opt_in" = true
  AND u."product_tips_opt_in" IS DISTINCT FROM false;
SELECT set_config('app.allow_unscoped_access', '', false);

CREATE TYPE "MarketingCampaignStatus" AS ENUM ('DRAFT', 'SENDING', 'PAUSED', 'SENT', 'CANCELLED');
CREATE TYPE "MarketingRecipientStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'BOUNCED', 'COMPLAINED', 'FAILED', 'SKIPPED');

CREATE TABLE "marketing_campaigns" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "preheader" VARCHAR(200),
    "content" JSONB NOT NULL,
    "segment" VARCHAR(20) NOT NULL DEFAULT 'all',
    "status" "MarketingCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_email" TEXT NOT NULL,
    "sent_by_email" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "marketing_campaigns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "marketing_campaigns_segment_check" CHECK ("segment" IN ('all', 'trial', 'paid'))
);
CREATE INDEX "marketing_campaigns_status_created_at_idx" ON "marketing_campaigns"("status", "created_at");

CREATE TABLE "marketing_campaign_recipients" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "user_id" UUID,
    "email" TEXT NOT NULL,
    "status" "MarketingRecipientStatus" NOT NULL DEFAULT 'QUEUED',
    "provider_message_id" TEXT,
    "last_error" VARCHAR(300),
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "first_opened_at" TIMESTAMPTZ(6),
    "open_count" INTEGER NOT NULL DEFAULT 0,
    "first_clicked_at" TIMESTAMPTZ(6),
    "click_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "marketing_campaign_recipients_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "marketing_campaign_recipients_campaign_id_email_key" ON "marketing_campaign_recipients"("campaign_id", "email");
CREATE INDEX "marketing_campaign_recipients_campaign_id_status_idx" ON "marketing_campaign_recipients"("campaign_id", "status");
CREATE INDEX "marketing_campaign_recipients_provider_message_id_idx" ON "marketing_campaign_recipients"("provider_message_id");
ALTER TABLE "marketing_campaign_recipients" ADD CONSTRAINT "marketing_campaign_recipients_campaign_id_fkey"
    FOREIGN KEY ("campaign_id") REFERENCES "marketing_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
BEGIN
  -- Platform-only tables: only explicit system access sees them.
  EXECUTE 'ALTER TABLE marketing_campaigns ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_marketing_campaigns_company ON marketing_campaigns';
  EXECUTE format('CREATE POLICY rls_marketing_campaigns_company ON marketing_campaigns USING (%s) WITH CHECK (%s)', unscoped, unscoped);
  EXECUTE 'ALTER TABLE marketing_campaigns FORCE ROW LEVEL SECURITY';

  EXECUTE 'ALTER TABLE marketing_campaign_recipients ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_marketing_campaign_recipients_company ON marketing_campaign_recipients';
  EXECUTE format('CREATE POLICY rls_marketing_campaign_recipients_company ON marketing_campaign_recipients USING (%s) WITH CHECK (%s)', unscoped, unscoped);
  EXECUTE 'ALTER TABLE marketing_campaign_recipients FORCE ROW LEVEL SECURITY';
END $$;
