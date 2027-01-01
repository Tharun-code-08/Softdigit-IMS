-- CRM round 2, step 3 (#1173): targets for each person, a dashboard of one's own, and approvals of a deal by rule, one
-- after the other.
-- Additive. Rollback: older code knows nothing of the rules, so a deal that waits for a second yes would be won by the
-- first one. Decide or refuse what is waiting before (SELECT title FROM crm_deals WHERE approval_by_rule). It also refuses a
-- CRM setup with parts, rights or reports it does not know, so take them out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE crm_setup_versions SET document = (document - 'dealRules')
--     || jsonb_build_object(
--       'ownerMay', COALESCE(document->'ownerMay', '[]'::jsonb) - 'pipelines' - 'lostReasons' - 'dealRules',
--       'staffReports', COALESCE(document->'staffReports', '[]'::jsonb) - 'forecast' - 'revenue_source',
--       'dashboardBoxes', COALESCE(document->'dashboardBoxes', '[]'::jsonb) - 'forecast' - 'revenue_source')
--     WHERE document ?| ARRAY['dealRules'] OR document->'ownerMay' ?| ARRAY['pipelines', 'lostReasons', 'dealRules']
--       OR document->'staffReports' ?| ARRAY['forecast', 'revenue_source'] OR document->'dashboardBoxes' ?| ARRAY['forecast', 'revenue_source'];
-- And reports made of what it does not know:
--   DELETE FROM crm_reports WHERE definition->>'dataset' NOT IN ('leads', 'deals');
CREATE TABLE "crm_targets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "won_value" DECIMAL(18,2),
    "deals_won" INTEGER,
    "new_leads" INTEGER,
    "calls" INTEGER,
    "calls_a_day" INTEGER,
    "set_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_targets_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "crm_dashboards" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "boxes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_dashboards_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "crm_deals" ADD COLUMN "approvals_left" UUID[] DEFAULT ARRAY[]::UUID[], ADD COLUMN "approval_by_rule" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "crm_targets_company_id_shop_id_user_id_month_key" ON "crm_targets"("company_id", "shop_id", "user_id", "month");
CREATE INDEX "crm_targets_company_id_month_idx" ON "crm_targets"("company_id", "month");
CREATE INDEX "crm_targets_shop_id_idx" ON "crm_targets"("shop_id");
CREATE INDEX "crm_targets_user_id_idx" ON "crm_targets"("user_id");
CREATE UNIQUE INDEX "crm_dashboards_company_id_user_id_key" ON "crm_dashboards"("company_id", "user_id");
CREATE INDEX "crm_dashboards_user_id_idx" ON "crm_dashboards"("user_id");
ALTER TABLE "crm_targets" ADD CONSTRAINT "crm_targets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_targets" ADD CONSTRAINT "crm_targets_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_targets" ADD CONSTRAINT "crm_targets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_dashboards" ADD CONSTRAINT "crm_dashboards_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_dashboards" ADD CONSTRAINT "crm_dashboards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_targets', 'crm_dashboards'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%s_company ON %I', t, t);
    EXECUTE format('CREATE POLICY rls_%s_company ON %I USING %s WITH CHECK %s', t, t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
