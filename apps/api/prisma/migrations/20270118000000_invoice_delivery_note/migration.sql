-- B3.5c: an invoice can be made from a delivery note (its goods, as delivered).
-- One nullable column on invoice_header with an index and a foreign key (ON DELETE SET NULL); existing invoices stay
-- NULL, no backfill. Rollback: drop the foreign key, index and column.

-- AlterTable
ALTER TABLE "invoice_header" ADD COLUMN     "delivery_note_id" UUID;

-- CreateIndex
CREATE INDEX "invoice_header_delivery_note_id_idx" ON "invoice_header"("delivery_note_id");

-- AddForeignKey
ALTER TABLE "invoice_header" ADD CONSTRAINT "invoice_header_delivery_note_id_fkey" FOREIGN KEY ("delivery_note_id") REFERENCES "delivery_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
