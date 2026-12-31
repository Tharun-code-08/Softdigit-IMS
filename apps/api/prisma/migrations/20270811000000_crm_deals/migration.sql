-- CRM step 4 (#1094): sales stages and deals. New tables only.
-- Rollback: drop tables crm_deal_events, crm_deal_items and crm_deals, then the type "CrmStageKind".

-- CreateEnum
CREATE TYPE "CrmStageKind" AS ENUM ('OPEN', 'WON', 'LOST');

-- CreateTable
CREATE TABLE "crm_deals" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "lead_id" UUID,
    "owner_id" UUID,
    "title" TEXT NOT NULL,
    "pipeline_key" TEXT NOT NULL,
    "stage_key" TEXT NOT NULL,
    "stage_kind" "CrmStageKind" NOT NULL,
    "value" DECIMAL(18,2),
    "expected_on" DATE,
    "lost_reason" TEXT,
    "lost_note" TEXT,
    "stage_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_deals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_deal_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "product_id" UUID,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "price" DECIMAL(14,2),
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "crm_deal_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_deal_events" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "pipeline_key" TEXT NOT NULL,
    "from_stage_key" TEXT,
    "stage_key" TEXT NOT NULL,
    "stage_name" TEXT NOT NULL,
    "stage_kind" "CrmStageKind" NOT NULL,
    "chance" INTEGER NOT NULL,
    "value" DECIMAL(18,2),
    "shop_id" UUID NOT NULL,
    "owner_id" UUID,
    "data" JSONB NOT NULL DEFAULT '{}',
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_deal_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_deals_company_id_shop_id_stage_kind_idx" ON "crm_deals"("company_id", "shop_id", "stage_kind");

-- CreateIndex
CREATE INDEX "crm_deals_company_id_pipeline_key_stage_key_idx" ON "crm_deals"("company_id", "pipeline_key", "stage_key");

-- CreateIndex
CREATE INDEX "crm_deals_lead_id_idx" ON "crm_deals"("lead_id");

-- CreateIndex
CREATE INDEX "crm_deals_contact_id_idx" ON "crm_deals"("contact_id");

-- CreateIndex
CREATE INDEX "crm_deals_owner_id_idx" ON "crm_deals"("owner_id");

-- CreateIndex
CREATE INDEX "crm_deal_items_deal_id_idx" ON "crm_deal_items"("deal_id");

-- CreateIndex
CREATE INDEX "crm_deal_items_product_id_idx" ON "crm_deal_items"("product_id");

-- CreateIndex
CREATE INDEX "crm_deal_items_company_id_idx" ON "crm_deal_items"("company_id");

-- CreateIndex
CREATE INDEX "crm_deal_events_deal_id_created_at_idx" ON "crm_deal_events"("deal_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_deal_events_company_id_created_at_idx" ON "crm_deal_events"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "crm_deal_events_company_id_pipeline_key_stage_key_idx" ON "crm_deal_events"("company_id", "pipeline_key", "stage_key");

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deal_items" ADD CONSTRAINT "crm_deal_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deal_items" ADD CONSTRAINT "crm_deal_items_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deal_items" ADD CONSTRAINT "crm_deal_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deal_events" ADD CONSTRAINT "crm_deal_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deal_events" ADD CONSTRAINT "crm_deal_events_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_deals ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_deals_company ON crm_deals;
  EXECUTE format('CREATE POLICY rls_crm_deals_company ON crm_deals USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_deals FORCE ROW LEVEL SECURITY;
END $$;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_deal_items ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_deal_items_company ON crm_deal_items;
  EXECUTE format('CREATE POLICY rls_crm_deal_items_company ON crm_deal_items USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_deal_items FORCE ROW LEVEL SECURITY;
END $$;

-- Every row belongs to one company.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_deal_events ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_deal_events_company ON crm_deal_events;
  EXECUTE format('CREATE POLICY rls_crm_deal_events_company ON crm_deal_events USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_deal_events FORCE ROW LEVEL SECURITY;
END $$;
