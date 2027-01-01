-- CRM round 2, step 6 (#1176): the shop's own fields on deals, people and companies, the price list's price of a product
-- on a deal, and the next step the AI suggests with its judgement.
-- Additive. Rollback: older code leaves the new columns alone, but refuses a CRM setup with settings it does not know,
-- so take them out first (the answers stay in their columns):
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   UPDATE crm_setup_versions SET document = jsonb_set(document - 'moreFields' - 'checks', '{ownerMay}', COALESCE(document->'ownerMay', '[]'::jsonb) - 'moreFields' - 'checks')
--     WHERE document ? 'moreFields' OR document ? 'checks' OR document->'ownerMay' ?| ARRAY['moreFields', 'checks'];
ALTER TABLE "crm_deals" ADD COLUMN "answers" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "crm_contacts" ADD COLUMN "answers" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "crm_organisations" ADD COLUMN "answers" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "crm_deal_items" ADD COLUMN "list_price" DECIMAL(14,2);
ALTER TABLE "crm_lead_scores" ADD COLUMN "next_step" TEXT;
