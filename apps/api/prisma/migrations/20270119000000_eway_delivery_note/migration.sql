-- B3.5d: an e-way bill can be made from a delivery note (a delivery challan).
-- One nullable column on eway_bills with an index and a foreign key (ON DELETE SET NULL); existing rows stay NULL.
-- Rollback: drop the foreign key, index and column.

-- AlterTable
ALTER TABLE "eway_bills" ADD COLUMN     "delivery_note_id" UUID;

-- CreateIndex
CREATE INDEX "eway_bills_delivery_note_id_idx" ON "eway_bills"("delivery_note_id");

-- AddForeignKey
ALTER TABLE "eway_bills" ADD CONSTRAINT "eway_bills_delivery_note_id_fkey" FOREIGN KEY ("delivery_note_id") REFERENCES "delivery_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
