-- B3.1b-2: a purchase order line can be ordered in another unit of the product (2 BOX at 600). Its quantity and
-- rate stay in the stock unit (24 at 50), as receipts are checked against them; these columns keep what was
-- ordered. Four nullable columns, no rewrite and no backfill. Rollback: drop the four columns.

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN     "entry_factor" DECIMAL(14,6),
ADD COLUMN     "entry_quantity" DECIMAL(12,3),
ADD COLUMN     "entry_rate" DECIMAL(14,4),
ADD COLUMN     "entry_uom" VARCHAR(20);
