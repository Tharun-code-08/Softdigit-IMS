-- Unused stock coming back to the warehouse against goods issues (WhatsApp and the app). Additive only: two new
-- tables, no change to any existing one, so the previous release keeps working if this one is rolled back.

CREATE TABLE "goods_issue_returns" (
  "id" UUID NOT NULL,
  "return_number" TEXT NOT NULL,
  "return_date" DATE NOT NULL,
  "shop_id" UUID NOT NULL,
  "remarks" TEXT,
  "source" TEXT,
  "status" "DocumentStatus" NOT NULL DEFAULT 'DRAFT',
  "posted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "created_by" UUID,
  "updated_by" UUID,
  CONSTRAINT "goods_issue_returns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "goods_issue_returns_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "goods_issue_returns_shop_id_return_number_key" ON "goods_issue_returns" ("shop_id", "return_number");
CREATE INDEX "goods_issue_returns_shop_id_return_date_idx" ON "goods_issue_returns" ("shop_id", "return_date");
CREATE INDEX "goods_issue_returns_shop_id_status_idx" ON "goods_issue_returns" ("shop_id", "status");

CREATE TABLE "goods_issue_return_items" (
  "id" UUID NOT NULL,
  "return_id" UUID NOT NULL,
  "gi_item_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "quantity" DECIMAL(12,3) NOT NULL,
  "uom" TEXT NOT NULL,
  "condition" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goods_issue_return_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "goods_issue_return_items_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "goods_issue_return_items_condition_check" CHECK ("condition" IN ('GOOD', 'OPENED', 'DAMAGED', 'EXPIRED')),
  CONSTRAINT "goods_issue_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "goods_issue_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "goods_issue_return_items_gi_item_id_fkey" FOREIGN KEY ("gi_item_id") REFERENCES "goods_issue_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "goods_issue_return_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "goods_issue_return_items_return_id_idx" ON "goods_issue_return_items" ("return_id");
CREATE INDEX "goods_issue_return_items_gi_item_id_idx" ON "goods_issue_return_items" ("gi_item_id");
CREATE INDEX "goods_issue_return_items_product_id_idx" ON "goods_issue_return_items" ("product_id");

-- Tenant isolation, the same fail-closed form as the goods issue tables: the return is visible only inside the
-- company that owns its shop (or with explicit system access); its lines follow their return.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text;
BEGIN
  cond := format('(%1$s OR EXISTS (SELECT 1 FROM shops s WHERE s.id = goods_issue_returns.shop_id AND s.company_id = %2$s))', unscoped, company);
  ALTER TABLE goods_issue_returns ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_goods_issue_returns_company ON goods_issue_returns;
  EXECUTE format('CREATE POLICY rls_goods_issue_returns_company ON goods_issue_returns USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE goods_issue_returns FORCE ROW LEVEL SECURITY;

  cond := format('(%s OR EXISTS (SELECT 1 FROM goods_issue_returns p WHERE p.id = goods_issue_return_items.return_id))', unscoped);
  ALTER TABLE goods_issue_return_items ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_goods_issue_return_items_company ON goods_issue_return_items;
  EXECUTE format('CREATE POLICY rls_goods_issue_return_items_company ON goods_issue_return_items USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE goods_issue_return_items FORCE ROW LEVEL SECURITY;
END $$;
