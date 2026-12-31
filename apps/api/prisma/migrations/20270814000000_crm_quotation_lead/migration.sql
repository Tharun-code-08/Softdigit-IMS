-- CRM step 5 (#1095): a quotation made from a lead that has no deal keeps the lead, so that what happens to it is told.
-- Rollback: drop the index and the column.

-- AlterTable
ALTER TABLE "sales_quote_header" ADD COLUMN "crm_lead_id" UUID;

-- CreateIndex
CREATE INDEX "sales_quote_header_crm_lead_id_idx" ON "sales_quote_header"("crm_lead_id");
