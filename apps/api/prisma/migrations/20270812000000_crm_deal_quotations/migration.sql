-- CRM step 4 (#1094): quotations of a deal, stage rules and approval. New nullable columns and one enum value.
-- Rollback: drop the new columns and indexes; the enum value CRM_DEAL stays unused.

-- AlterEnum
ALTER TYPE "ApprovalType" ADD VALUE 'CRM_DEAL';

-- AlterTable
ALTER TABLE "sales_quote_header" ADD COLUMN "crm_deal_id" UUID,
ADD COLUMN "sales_person_id" UUID,
ADD COLUMN "refused_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "crm_deals" ADD COLUMN "approval_id" UUID,
ADD COLUMN "pending_stage_key" TEXT;

-- AlterTable
ALTER TABLE "crm_deal_events" ADD COLUMN "source_key" TEXT;

-- CreateIndex
CREATE INDEX "sales_quote_header_crm_deal_id_idx" ON "sales_quote_header"("crm_deal_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_deals_approval_id_key" ON "crm_deals"("approval_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_deal_events_company_id_source_key_key" ON "crm_deal_events"("company_id", "source_key");

-- AddForeignKey
ALTER TABLE "sales_quote_header" ADD CONSTRAINT "sales_quote_header_sales_person_id_fkey" FOREIGN KEY ("sales_person_id") REFERENCES "sales_persons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
