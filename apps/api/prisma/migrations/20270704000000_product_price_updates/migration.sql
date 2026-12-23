-- Price updates (Guest house template): when a confirmed purchase order's rate differs from the product's purchase
-- price, both prices are kept here. A record only: the product's own price is not changed.

CREATE TABLE "product_price_updates" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "shop_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "po_header_id" UUID NOT NULL,
  "old_price" DECIMAL(12,2) NOT NULL,
  "new_price" DECIMAL(12,2) NOT NULL,
  "changed_on" DATE NOT NULL,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_price_updates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "product_price_updates_po_header_id_product_id_new_price_key" ON "product_price_updates"("po_header_id", "product_id", "new_price");
CREATE INDEX "product_price_updates_company_id_changed_on_idx" ON "product_price_updates"("company_id", "changed_on");
CREATE INDEX "product_price_updates_product_id_idx" ON "product_price_updates"("product_id");
CREATE INDEX "product_price_updates_shop_id_idx" ON "product_price_updates"("shop_id");

ALTER TABLE "product_price_updates" ADD CONSTRAINT "product_price_updates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_price_updates" ADD CONSTRAINT "product_price_updates_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_price_updates" ADD CONSTRAINT "product_price_updates_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_price_updates" ADD CONSTRAINT "product_price_updates_po_header_id_fkey" FOREIGN KEY ("po_header_id") REFERENCES "purchase_order_header"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant isolation (fail closed, company scoped).
ALTER TABLE "product_price_updates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_product_price_updates_company ON "product_price_updates"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "product_price_updates" FORCE ROW LEVEL SECURITY;
