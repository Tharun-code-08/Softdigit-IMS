-- A till's service line keeps the text that was billed (a guest house menu item's name) on the order line.
ALTER TABLE "sales_order_items" ADD COLUMN "description" TEXT;
