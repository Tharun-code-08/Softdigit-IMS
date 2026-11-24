-- B3.3c: purchase orders, RFQs and stock transfers remember the material request they were made from.
-- Three nullable columns with indexes and foreign keys (ON DELETE SET NULL); existing rows stay NULL, no backfill.
-- Rollback: drop the three foreign keys, indexes and columns.

-- AlterTable
ALTER TABLE "purchase_order_header" ADD COLUMN     "material_request_id" UUID;

-- AlterTable
ALTER TABLE "rfq_header" ADD COLUMN     "material_request_id" UUID;

-- AlterTable
ALTER TABLE "stock_transfer_header" ADD COLUMN     "material_request_id" UUID;

-- CreateIndex
CREATE INDEX "purchase_order_header_material_request_id_idx" ON "purchase_order_header"("material_request_id");

-- CreateIndex
CREATE INDEX "rfq_header_material_request_id_idx" ON "rfq_header"("material_request_id");

-- CreateIndex
CREATE INDEX "stock_transfer_header_material_request_id_idx" ON "stock_transfer_header"("material_request_id");

-- AddForeignKey
ALTER TABLE "rfq_header" ADD CONSTRAINT "rfq_header_material_request_id_fkey" FOREIGN KEY ("material_request_id") REFERENCES "material_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_header" ADD CONSTRAINT "purchase_order_header_material_request_id_fkey" FOREIGN KEY ("material_request_id") REFERENCES "material_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_header" ADD CONSTRAINT "stock_transfer_header_material_request_id_fkey" FOREIGN KEY ("material_request_id") REFERENCES "material_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
