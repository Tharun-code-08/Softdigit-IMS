-- B3.1c-2: quotation lines can be entered in another unit of the product (2 BOX at 600). Their quantity, unit
-- and rate stay in the stock unit (24 PCS at 50); these columns keep what was entered, and go with the lines
-- into the sales order. Four nullable columns, no rewrite and no backfill. Rollback: drop the four columns.

-- AlterTable
ALTER TABLE "sales_quote_items" ADD COLUMN     "entry_factor" DECIMAL(14,6),
ADD COLUMN     "entry_quantity" DECIMAL(12,3),
ADD COLUMN     "entry_rate" DECIMAL(14,4),
ADD COLUMN     "entry_uom" VARCHAR(20);
