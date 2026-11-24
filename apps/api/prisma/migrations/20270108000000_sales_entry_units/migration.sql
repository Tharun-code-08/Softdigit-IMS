-- B3.1c: sales order lines (and the invoice lines made from them) can be entered in another unit of the
-- product (2 BOX at 600). Their quantity, unit and rate stay in the stock unit (24 PCS at 50) for stock and
-- reports; these columns keep what was entered. Eight nullable columns, no rewrite and no backfill.
-- Rollback: drop the four entry_* columns from invoice_items and from sales_order_items.

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "entry_factor" DECIMAL(14,6),
ADD COLUMN     "entry_quantity" DECIMAL(12,3),
ADD COLUMN     "entry_rate" DECIMAL(14,4),
ADD COLUMN     "entry_uom" VARCHAR(20);

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "entry_factor" DECIMAL(14,6),
ADD COLUMN     "entry_quantity" DECIMAL(12,3),
ADD COLUMN     "entry_rate" DECIMAL(14,4),
ADD COLUMN     "entry_uom" VARCHAR(20);
