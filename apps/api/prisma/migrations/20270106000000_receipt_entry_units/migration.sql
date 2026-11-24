-- B3.1b: a goods receipt line can be entered in another unit of the product (2 BOX at 600). Its quantity, unit
-- and rate stay in the stock unit (24 PCS at 50) for the stock ledger; these columns keep what was entered.
-- Four nullable columns, no rewrite and no backfill (existing lines were entered in the stock unit).
-- Rollback: drop the four columns.

-- AlterTable
ALTER TABLE "goods_receipt_items" ADD COLUMN     "entry_factor" DECIMAL(14,6),
ADD COLUMN     "entry_quantity" DECIMAL(12,3),
ADD COLUMN     "entry_rate" DECIMAL(14,4),
ADD COLUMN     "entry_uom" VARCHAR(20);
