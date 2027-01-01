-- CRM round 2, step 1B (#1171): people and companies can be added without a lead, a company can belong to another one,
-- and two records that only look the same can be told apart for good.
-- Additive. Rollback: older code shows a person only through a lead, so one that was added without a lead is not shown
-- there; nothing is lost. Older code also refuses a CRM setup with settings it does not know, so take them out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE crm_setup_versions SET document = jsonb_set(document - 'customerMoney', '{ownerMay}', COALESCE(document->'ownerMay', '[]'::jsonb) - 'customerMoney')
--     WHERE document ? 'customerMoney' OR document->'ownerMay' ? 'customerMoney';
ALTER TABLE "crm_contacts" ADD COLUMN "owner_id" UUID, ADD COLUMN "created_by_id" UUID;
ALTER TABLE "crm_organisations" ADD COLUMN "owner_id" UUID, ADD COLUMN "created_by_id" UUID, ADD COLUMN "parent_id" UUID;

CREATE TABLE "crm_not_same" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "a_id" UUID NOT NULL,
    "b_id" UUID NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_not_same_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "crm_contacts_owner_id_idx" ON "crm_contacts"("owner_id");
CREATE INDEX "crm_organisations_parent_id_idx" ON "crm_organisations"("parent_id");
CREATE UNIQUE INDEX "crm_not_same_company_id_a_id_b_id_key" ON "crm_not_same"("company_id", "a_id", "b_id");

ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_organisations" ADD CONSTRAINT "crm_organisations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_organisations" ADD CONSTRAINT "crm_organisations_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "crm_organisations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_not_same" ADD CONSTRAINT "crm_not_same_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE crm_not_same ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_crm_not_same_company ON crm_not_same;
  EXECUTE format('CREATE POLICY rls_crm_not_same_company ON crm_not_same USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE crm_not_same FORCE ROW LEVEL SECURITY;
END $$;
