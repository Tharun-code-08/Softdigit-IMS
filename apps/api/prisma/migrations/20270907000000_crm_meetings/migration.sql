-- CRM round 2, step 6 (#1176): meetings with a booking page and a private calendar address, points for purchases and
-- birthdays, and visits at customers.
-- Additive. Rollback: older code refuses a CRM setup with parts and switches it does not know, does not know the notice of
-- a meeting, and would write to customers about a birthday as if it were a service. Take these out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE crm_setup_versions SET document = jsonb_set(document - 'loyalty' - 'visits', '{ownerMay}', COALESCE(document->'ownerMay', '[]'::jsonb) - 'loyalty' - 'visits')
--     WHERE document ?| ARRAY['loyalty', 'visits'] OR document->'ownerMay' ?| ARRAY['loyalty', 'visits'];
--   UPDATE crm_setup_versions SET document = jsonb_set(document, '{features}', (document->'features') - 'meetings' - 'booking' - 'loyalty' - 'visits')
--     WHERE document->'features' ?| ARRAY['meetings', 'booking', 'loyalty', 'visits'];
--   DELETE FROM notifications WHERE type = 'CRM_MEETING';
--   DELETE FROM crm_care_items WHERE kind = 'BIRTHDAY';
--   DELETE FROM crm_care_rules WHERE kind = 'BIRTHDAY';
-- Older code shows the form behind a booking page in the list of lead forms, closed. It can stay there.
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'CRM_MEETING';

ALTER TABLE "crm_contacts" ADD COLUMN "birth_day" INTEGER, ADD COLUMN "birth_month" INTEGER, ADD COLUMN "birth_year" INTEGER;

CREATE TABLE "crm_booking_pages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "public_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "intro" TEXT NOT NULL DEFAULT '',
    "host_ids" UUID[] NOT NULL,
    "minutes" INTEGER NOT NULL,
    "gap_minutes" INTEGER NOT NULL,
    "notice_hours" INTEGER NOT NULL,
    "days_ahead" INTEGER NOT NULL,
    "place" TEXT,
    "link" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_booking_pages_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "crm_meetings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "place" TEXT,
    "link" TEXT,
    "note" TEXT,
    "state" TEXT NOT NULL DEFAULT 'PLANNED',
    "outcome" TEXT,
    "host_id" UUID,
    "created_by_id" UUID,
    "lead_id" UUID,
    "deal_id" UUID,
    "contact_id" UUID,
    "booking_page_id" UUID,
    "submission_id" UUID,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "reminded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_meetings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "crm_meetings_one_record" CHECK (num_nonnulls("lead_id", "deal_id", "contact_id") <= 1),
    CONSTRAINT "crm_meetings_has_length" CHECK ("ends_at" > "starts_at")
);
CREATE TABLE "crm_meeting_people" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "user_id" UUID,
    "contact_id" UUID,
    "invite" TEXT NOT NULL DEFAULT 'NONE',
    "invite_note" TEXT,
    "invited_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_meeting_people_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "crm_meeting_people_one_person" CHECK (num_nonnulls("user_id", "contact_id") = 1)
);
CREATE TABLE "crm_calendar_feeds" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_calendar_feeds_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "crm_loyalty_entries" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "on_day" DATE NOT NULL,
    "expires_on" DATE,
    "rate" INTEGER,
    "source_key" TEXT NOT NULL,
    "about" TEXT NOT NULL DEFAULT '',
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_loyalty_entries_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "crm_visits" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "on_day" DATE NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "purpose" TEXT NOT NULL DEFAULT '',
    "lead_id" UUID,
    "contact_id" UUID,
    "customer_id" UUID,
    "checked_in_at" TIMESTAMPTZ(6),
    "checked_out_at" TIMESTAMPTZ(6),
    "outcome" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_visits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "crm_visits_one_record" CHECK (num_nonnulls("lead_id", "contact_id", "customer_id") = 1)
);
CREATE TABLE "crm_visit_places" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "visit_id" UUID NOT NULL,
    "at" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION NOT NULL,
    "taken_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_visit_places_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "crm_booking_pages_form_id_key" ON "crm_booking_pages"("form_id");
CREATE UNIQUE INDEX "crm_booking_pages_public_key_key" ON "crm_booking_pages"("public_key");
CREATE INDEX "crm_booking_pages_company_id_shop_id_idx" ON "crm_booking_pages"("company_id", "shop_id");
CREATE UNIQUE INDEX "crm_meetings_submission_id_key" ON "crm_meetings"("submission_id");
CREATE INDEX "crm_meetings_company_id_host_id_starts_at_idx" ON "crm_meetings"("company_id", "host_id", "starts_at");
CREATE INDEX "crm_meetings_company_id_shop_id_starts_at_idx" ON "crm_meetings"("company_id", "shop_id", "starts_at");
CREATE INDEX "crm_meetings_state_starts_at_idx" ON "crm_meetings"("state", "starts_at");
CREATE INDEX "crm_meetings_lead_id_idx" ON "crm_meetings"("lead_id");
CREATE INDEX "crm_meetings_deal_id_idx" ON "crm_meetings"("deal_id");
CREATE INDEX "crm_meetings_contact_id_idx" ON "crm_meetings"("contact_id");
CREATE UNIQUE INDEX "crm_meeting_people_meeting_id_user_id_key" ON "crm_meeting_people"("meeting_id", "user_id");
CREATE UNIQUE INDEX "crm_meeting_people_meeting_id_contact_id_key" ON "crm_meeting_people"("meeting_id", "contact_id");
CREATE INDEX "crm_meeting_people_company_id_user_id_idx" ON "crm_meeting_people"("company_id", "user_id");
CREATE INDEX "crm_meeting_people_contact_id_idx" ON "crm_meeting_people"("contact_id");
CREATE INDEX "crm_meeting_people_invite_updated_at_idx" ON "crm_meeting_people"("invite", "updated_at");
CREATE UNIQUE INDEX "crm_calendar_feeds_token_hash_key" ON "crm_calendar_feeds"("token_hash");
CREATE UNIQUE INDEX "crm_calendar_feeds_company_id_user_id_key" ON "crm_calendar_feeds"("company_id", "user_id");
CREATE UNIQUE INDEX "crm_loyalty_entries_company_id_source_key_key" ON "crm_loyalty_entries"("company_id", "source_key");
CREATE INDEX "crm_loyalty_entries_customer_id_on_day_idx" ON "crm_loyalty_entries"("customer_id", "on_day");
CREATE INDEX "crm_visits_company_id_user_id_on_day_idx" ON "crm_visits"("company_id", "user_id", "on_day");
CREATE INDEX "crm_visits_company_id_shop_id_on_day_idx" ON "crm_visits"("company_id", "shop_id", "on_day");
CREATE INDEX "crm_visits_lead_id_idx" ON "crm_visits"("lead_id");
CREATE INDEX "crm_visits_contact_id_idx" ON "crm_visits"("contact_id");
CREATE INDEX "crm_visits_customer_id_idx" ON "crm_visits"("customer_id");
CREATE UNIQUE INDEX "crm_visit_places_visit_id_at_key" ON "crm_visit_places"("visit_id", "at");
CREATE INDEX "crm_visit_places_company_id_taken_at_idx" ON "crm_visit_places"("company_id", "taken_at");

ALTER TABLE "crm_booking_pages" ADD CONSTRAINT "crm_booking_pages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_booking_pages" ADD CONSTRAINT "crm_booking_pages_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_booking_pages" ADD CONSTRAINT "crm_booking_pages_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "crm_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_booking_page_id_fkey" FOREIGN KEY ("booking_page_id") REFERENCES "crm_booking_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_meeting_people" ADD CONSTRAINT "crm_meeting_people_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meeting_people" ADD CONSTRAINT "crm_meeting_people_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "crm_meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meeting_people" ADD CONSTRAINT "crm_meeting_people_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_meeting_people" ADD CONSTRAINT "crm_meeting_people_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_calendar_feeds" ADD CONSTRAINT "crm_calendar_feeds_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_calendar_feeds" ADD CONSTRAINT "crm_calendar_feeds_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_loyalty_entries" ADD CONSTRAINT "crm_loyalty_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_loyalty_entries" ADD CONSTRAINT "crm_loyalty_entries_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_loyalty_entries" ADD CONSTRAINT "crm_loyalty_entries_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visits" ADD CONSTRAINT "crm_visits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visits" ADD CONSTRAINT "crm_visits_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visits" ADD CONSTRAINT "crm_visits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visits" ADD CONSTRAINT "crm_visits_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visits" ADD CONSTRAINT "crm_visits_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visits" ADD CONSTRAINT "crm_visits_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visit_places" ADD CONSTRAINT "crm_visit_places_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_visit_places" ADD CONSTRAINT "crm_visit_places_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "crm_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_booking_pages', 'crm_meetings', 'crm_meeting_people', 'crm_calendar_feeds', 'crm_loyalty_entries', 'crm_visits', 'crm_visit_places'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%s_company ON %I', t, t);
    EXECUTE format('CREATE POLICY rls_%s_company ON %I USING %s WITH CHECK %s', t, t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
