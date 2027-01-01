-- CRM round 2, step 1 (#1171): a deleted lead or deal waits in the Bin for 30 days and can be restored.
-- Additive. Rollback: restore or remove what is in the Bin first, because older code does not know the mark and would
-- show those records again. The tables have row-level security, so without the first line nothing is removed:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM crm_deals WHERE deleted_at IS NOT NULL;
--   DELETE FROM crm_leads WHERE deleted_at IS NOT NULL;
-- Older code also refuses saved views it does not know (the whole settings of that person then fail to load):
--   UPDATE user_preferences SET prefs = prefs - 'moreViews' WHERE scope = 'crm' AND prefs ? 'moreViews';
-- and then clear the cached preferences in Redis, or wait until they expire.
ALTER TABLE "crm_leads" ADD COLUMN "deleted_at" TIMESTAMPTZ(6), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "crm_deals" ADD COLUMN "deleted_at" TIMESTAMPTZ(6), ADD COLUMN "deleted_by_id" UUID;
CREATE INDEX "crm_leads_company_id_deleted_at_idx" ON "crm_leads"("company_id", "deleted_at");
CREATE INDEX "crm_deals_company_id_deleted_at_idx" ON "crm_deals"("company_id", "deleted_at");
