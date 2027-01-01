-- CRM round 2, step 1E (#1171): the data of a person is deleted on request. What stays is a record without a name, and a
-- mark of each number and email that cannot be read back, so that nobody writes to the person first again.
-- Additive. Rollback: older code does not know the marks and could write to such a person again, so keep these tables. It
-- also refuses a CRM setup with settings it does not know, so take them out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE crm_setup_versions SET document = jsonb_set(document - 'cleanup', '{ownerMay}', COALESCE(document->'ownerMay', '[]'::jsonb) - 'cleanup')
--     WHERE document ? 'cleanup' OR document->'ownerMay' ? 'cleanup';
CREATE TABLE "crm_erasures" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "asked_by" TEXT NOT NULL,
    "removed" JSONB NOT NULL,
    "done_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_erasures_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "crm_erased_points" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "erasure_id" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_erased_points_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "crm_erasures_company_id_created_at_idx" ON "crm_erasures"("company_id", "created_at");
CREATE INDEX "crm_erased_points_company_id_hash_idx" ON "crm_erased_points"("company_id", "hash");
CREATE INDEX "crm_erased_points_erasure_id_idx" ON "crm_erased_points"("erasure_id");
ALTER TABLE "crm_erasures" ADD CONSTRAINT "crm_erasures_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_erased_points" ADD CONSTRAINT "crm_erased_points_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_erased_points" ADD CONSTRAINT "crm_erased_points_erasure_id_fkey" FOREIGN KEY ("erasure_id") REFERENCES "crm_erasures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_erasures', 'crm_erased_points'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%s_company ON %I', t, t);
    EXECUTE format('CREATE POLICY rls_%s_company ON %I USING %s WITH CHECK %s', t, t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
