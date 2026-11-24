-- B3.1d: a barcode can be on one of a product's units (a box); scanning it is one of that unit. One nullable
-- column (empty: one stock unit, as every existing barcode) and its foreign key; no rewrite and no backfill.
-- Rollback: drop the foreign key and the column.

-- AlterTable
ALTER TABLE "product_barcodes" ADD COLUMN     "uom_id" UUID;

-- AddForeignKey
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
