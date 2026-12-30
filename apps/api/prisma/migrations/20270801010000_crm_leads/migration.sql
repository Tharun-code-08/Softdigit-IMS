-- CRM step 1 (#1091): leads, the people behind them, what was done, and the setup of a company (module crm, off by default).
-- Only new tables; nothing existing is changed or rewritten.
-- Rollback: drop the ten crm_ tables, the function crm_permission_is_kept and the seven "Crm..." types.

-- CreateEnum
CREATE TYPE "CrmStatusKind" AS ENUM ('NEW', 'WORKING', 'QUALIFIED', 'CONVERTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "CrmContactPointKind" AS ENUM ('PHONE', 'EMAIL');

-- CreateEnum
CREATE TYPE "CrmActivityType" AS ENUM ('CALL', 'NOTE', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "CrmChannel" AS ENUM ('WHATSAPP', 'PHONE', 'AI_PHONE', 'EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "CrmPurpose" AS ENUM ('ENQUIRY', 'SERVICE', 'PROMOTION');

-- CreateEnum
CREATE TYPE "CrmPermissionBasis" AS ENUM ('ENQUIRY', 'PERMISSION', 'RUNNING_ORDER');

-- CreateEnum
CREATE TYPE "CrmSetupState" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "crm_people" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "merged_into_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_people_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_contact_points" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "kind" "CrmContactPointKind" NOT NULL,
    "value" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_contact_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_contact_permissions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "contact_point_id" UUID NOT NULL,
    "shop_id" UUID,
    "channel" "CrmChannel" NOT NULL,
    "purpose" "CrmPurpose" NOT NULL,
    "given" BOOLEAN NOT NULL,
    "basis" "CrmPermissionBasis" NOT NULL,
    "text" TEXT NOT NULL,
    "text_version" INTEGER NOT NULL DEFAULT 1,
    "source" TEXT NOT NULL,
    "proof" TEXT,
    "valid_until" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_contact_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_organisations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID,
    "name" TEXT NOT NULL,
    "gstin" TEXT,
    "city" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_organisations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_contacts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID,
    "person_id" UUID NOT NULL,
    "organisation_id" UUID,
    "customer_id" UUID,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "city" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_leads" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID,
    "person_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "need" TEXT NOT NULL DEFAULT '',
    "product_group" TEXT,
    "quantity" TEXT,
    "budget" DECIMAL(18,2),
    "needed_by" DATE,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "status_key" TEXT NOT NULL,
    "status_kind" "CrmStatusKind" NOT NULL,
    "status_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_reason" TEXT,
    "owner_id" UUID,
    "team_id" UUID,
    "source_key" TEXT NOT NULL,
    "latest_source_key" TEXT NOT NULL,
    "campaign" TEXT,
    "enquiry_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_follow_up_at" TIMESTAMPTZ(6),
    "first_contact_at" TIMESTAMPTZ(6),
    "converted_at" TIMESTAMPTZ(6),
    "customer_id" UUID,
    "previous_lead_id" UUID,
    "import_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_activities" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "type" "CrmActivityType" NOT NULL,
    "outcome" TEXT,
    "body" TEXT,
    "due_at" TIMESTAMPTZ(6),
    "done_at" TIMESTAMPTZ(6),
    "reminded_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_lead_events" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "from_status_key" TEXT,
    "to_status_key" TEXT,
    "rule" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "undone_at" TIMESTAMPTZ(6),
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_lead_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_setup_versions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "based_on" INTEGER NOT NULL DEFAULT 0,
    "state" "CrmSetupState" NOT NULL DEFAULT 'DRAFT',
    "document" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT,
    "created_by_id" UUID,
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_setup_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_imports" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "rows" INTEGER NOT NULL,
    "added" INTEGER NOT NULL,
    "known" INTEGER NOT NULL,
    "skipped" INTEGER NOT NULL,
    "taken_back_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_people_company_id_idx" ON "crm_people"("company_id");

-- CreateIndex
CREATE INDEX "crm_contact_points_person_id_idx" ON "crm_contact_points"("person_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_contact_points_company_id_kind_value_key" ON "crm_contact_points"("company_id", "kind", "value");

-- CreateIndex
CREATE INDEX "crm_contact_permissions_contact_point_id_channel_purpose_cr_idx" ON "crm_contact_permissions"("contact_point_id", "channel", "purpose", "created_at");

-- CreateIndex
CREATE INDEX "crm_contact_permissions_company_id_idx" ON "crm_contact_permissions"("company_id");

-- CreateIndex
CREATE INDEX "crm_organisations_company_id_shop_id_name_idx" ON "crm_organisations"("company_id", "shop_id", "name");

-- CreateIndex
CREATE INDEX "crm_contacts_company_id_shop_id_person_id_idx" ON "crm_contacts"("company_id", "shop_id", "person_id");

-- CreateIndex
CREATE INDEX "crm_contacts_person_id_idx" ON "crm_contacts"("person_id");

-- CreateIndex
CREATE INDEX "crm_contacts_organisation_id_idx" ON "crm_contacts"("organisation_id");

-- CreateIndex
CREATE INDEX "crm_contacts_customer_id_idx" ON "crm_contacts"("customer_id");

-- CreateIndex
CREATE INDEX "crm_leads_company_id_shop_id_status_kind_created_at_idx" ON "crm_leads"("company_id", "shop_id", "status_kind", "created_at");

-- CreateIndex
CREATE INDEX "crm_leads_company_id_owner_id_next_follow_up_at_idx" ON "crm_leads"("company_id", "owner_id", "next_follow_up_at");

-- CreateIndex
CREATE INDEX "crm_leads_company_id_created_at_idx" ON "crm_leads"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_leads_person_id_idx" ON "crm_leads"("person_id");

-- CreateIndex
CREATE INDEX "crm_leads_contact_id_idx" ON "crm_leads"("contact_id");

-- CreateIndex
CREATE INDEX "crm_leads_import_id_idx" ON "crm_leads"("import_id");

-- CreateIndex
CREATE INDEX "crm_activities_lead_id_created_at_idx" ON "crm_activities"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_activities_type_due_at_idx" ON "crm_activities"("type", "due_at");

-- CreateIndex
CREATE INDEX "crm_activities_company_id_idx" ON "crm_activities"("company_id");

-- CreateIndex
CREATE INDEX "crm_lead_events_lead_id_created_at_idx" ON "crm_lead_events"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_lead_events_company_id_idx" ON "crm_lead_events"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_setup_versions_company_id_version_key" ON "crm_setup_versions"("company_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "crm_imports_company_id_key_key" ON "crm_imports"("company_id", "key");

-- AddForeignKey
ALTER TABLE "crm_people" ADD CONSTRAINT "crm_people_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_people" ADD CONSTRAINT "crm_people_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "crm_people"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contact_points" ADD CONSTRAINT "crm_contact_points_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contact_points" ADD CONSTRAINT "crm_contact_points_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "crm_people"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contact_permissions" ADD CONSTRAINT "crm_contact_permissions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contact_permissions" ADD CONSTRAINT "crm_contact_permissions_contact_point_id_fkey" FOREIGN KEY ("contact_point_id") REFERENCES "crm_contact_points"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_organisations" ADD CONSTRAINT "crm_organisations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_organisations" ADD CONSTRAINT "crm_organisations_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "crm_people"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "crm_organisations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "crm_people"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_previous_lead_id_fkey" FOREIGN KEY ("previous_lead_id") REFERENCES "crm_leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "crm_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_lead_events" ADD CONSTRAINT "crm_lead_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_lead_events" ADD CONSTRAINT "crm_lead_events_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_lead_events" ADD CONSTRAINT "crm_lead_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_setup_versions" ADD CONSTRAINT "crm_setup_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_imports" ADD CONSTRAINT "crm_imports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_imports" ADD CONSTRAINT "crm_imports_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One draft at a time.
CREATE UNIQUE INDEX "crm_setup_versions_one_draft" ON "crm_setup_versions"("company_id") WHERE "state" = 'DRAFT';

-- One relationship per person and shop, also for the company list (shop_id empty).
CREATE UNIQUE INDEX "crm_contacts_one_per_shop" ON "crm_contacts"("company_id", "person_id", COALESCE("shop_id", '00000000-0000-0000-0000-000000000000'::uuid));

-- A permission to contact is evidence: it is added, never changed. A withdrawal is a new row.
CREATE FUNCTION crm_permission_is_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'crm_contact_permissions rows are never changed; add a new one';
END $$;
CREATE TRIGGER crm_permission_is_kept BEFORE UPDATE ON "crm_contact_permissions" FOR EACH ROW EXECUTE FUNCTION crm_permission_is_kept();

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'crm_people', 'crm_contact_points', 'crm_contact_permissions', 'crm_organisations', 'crm_contacts',
    'crm_leads', 'crm_activities', 'crm_lead_events', 'crm_setup_versions', 'crm_imports'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
