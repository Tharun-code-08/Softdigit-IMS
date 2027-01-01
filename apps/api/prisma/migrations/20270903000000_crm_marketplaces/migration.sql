-- CRM round 2, step 4 (#1174): leads from IndiaMART, TradeIndia and JustDial.
-- Additive. Rollback: older code cannot read the value MARKETPLACE and refuses a CRM setup with settings it does not know,
-- so first turn those submissions into ones it knows and take the settings out:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE crm_submissions SET state = 'FAILED' WHERE via = 'MARKETPLACE' AND state = 'NEW';
--   UPDATE crm_submissions SET via = 'HOOK' WHERE via = 'MARKETPLACE';
--   UPDATE crm_setup_versions SET document = document #- '{features,marketplaces}' WHERE document->'features' ? 'marketplaces';
--   UPDATE crm_setup_versions SET document = jsonb_set(document, '{assignment}', COALESCE((SELECT jsonb_agg(rule ORDER BY at) FROM jsonb_array_elements(document->'assignment') WITH ORDINALITY AS rules(rule, at) WHERE NOT rule ? 'sources'), '[]'::jsonb))
--     WHERE jsonb_path_exists(document, '$.assignment[*].sources');
-- That drops the rules that name a source: without it they would fit every lead. Keep the two tables, so that going forward
-- again makes no second lead of an enquiry. The value of the enum can stay.

-- AlterEnum
ALTER TYPE "CrmSubmissionVia" ADD VALUE 'MARKETPLACE';

-- CreateTable
CREATE TABLE "crm_marketplaces" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "marketplace" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "secret_hash" TEXT,
    "credentials" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "fetched_to" TIMESTAMPTZ(6),
    "next_fetch_at" TIMESTAMPTZ(6),
    "tried_at" TIMESTAMPTZ(6),
    "answered_at" TIMESTAMPTZ(6),
    "failures" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "crm_marketplaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_marketplace_enquiries" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "marketplace" TEXT NOT NULL,
    "mark" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_marketplace_enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crm_marketplaces_public_key_key" ON "crm_marketplaces"("public_key");

-- CreateIndex
CREATE INDEX "crm_marketplaces_next_fetch_at_idx" ON "crm_marketplaces"("next_fetch_at");

-- CreateIndex
CREATE UNIQUE INDEX "crm_marketplaces_company_id_shop_id_marketplace_key" ON "crm_marketplaces"("company_id", "shop_id", "marketplace");

-- CreateIndex
CREATE UNIQUE INDEX "crm_marketplace_enquiries_company_id_marketplace_mark_key" ON "crm_marketplace_enquiries"("company_id", "marketplace", "mark");

-- AddForeignKey
ALTER TABLE "crm_marketplaces" ADD CONSTRAINT "crm_marketplaces_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_marketplace_enquiries" ADD CONSTRAINT "crm_marketplace_enquiries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every row belongs to one company.
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_marketplaces', 'crm_marketplace_enquiries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%s_company ON %I', t, t);
    EXECUTE format('CREATE POLICY rls_%s_company ON %I USING %s WITH CHECK %s', t, t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
