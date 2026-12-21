-- A product category can name the chart-of-accounts account its stock posts to (e.g. Finished Goods,
-- Spares), so the books split Stock In Hand by what the stock is. Null keeps the default: the company's
-- Stock In Hand takes every movement of the category, exactly as before.

ALTER TABLE "product_categories" ADD COLUMN "stock_account_id" UUID;

ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_stock_account_id_fkey"
  FOREIGN KEY ("stock_account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "product_categories_stock_account_id_idx" ON "product_categories"("stock_account_id");
