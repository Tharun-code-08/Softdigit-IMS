-- CRM round 2, step 1 (#1171): a deleted lead or deal waits in the Bin for 30 days and can be restored.
-- Additive. Rollback: restore or remove what is in the Bin first, because older code does not know the mark and would
-- show those records again:
--   DELETE FROM crm_deals WHERE deleted_at IS NOT NULL; DELETE FROM crm_leads WHERE deleted_at IS NOT NULL;
ALTER TABLE "crm_leads" ADD COLUMN "deleted_at" TIMESTAMPTZ(6), ADD COLUMN "deleted_by_id" UUID;
ALTER TABLE "crm_deals" ADD COLUMN "deleted_at" TIMESTAMPTZ(6), ADD COLUMN "deleted_by_id" UUID;
CREATE INDEX "crm_leads_company_id_deleted_at_idx" ON "crm_leads"("company_id", "deleted_at");
CREATE INDEX "crm_deals_company_id_deleted_at_idx" ON "crm_deals"("company_id", "deleted_at");
