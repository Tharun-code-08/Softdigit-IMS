-- B2.1 (pricing), slice a: price lists, item prices and pricing rules, and a product's MRP.
-- New tables only: nothing changes for a tenant until the pricing module is switched on.

-- CreateEnum
CREATE TYPE "PriceListKind" AS ENUM ('SELLING', 'BUYING');

-- CreateEnum
CREATE TYPE "PricingRuleScope" AS ENUM ('ALL', 'PRODUCT', 'CATEGORY', 'BRAND');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "mrp" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "price_lists" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PriceListKind" NOT NULL DEFAULT 'SELLING',
    "currency" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "shop_id" UUID,
    "customer_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "price_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_prices" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "uom" TEXT,
    "rate" DECIMAL(14,2) NOT NULL,
    "valid_from" DATE,
    "valid_upto" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "item_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_rules" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PriceListKind" NOT NULL DEFAULT 'SELLING',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "stackable" BOOLEAN NOT NULL DEFAULT false,
    "stop_further" BOOLEAN NOT NULL DEFAULT false,
    "scope" "PricingRuleScope" NOT NULL DEFAULT 'ALL',
    "product_id" UUID,
    "category" TEXT,
    "brand" TEXT,
    "customer_id" UUID,
    "shop_id" UUID,
    "min_qty" DECIMAL(12,3),
    "max_qty" DECIMAL(12,3),
    "min_amount" DECIMAL(14,2),
    "max_amount" DECIMAL(14,2),
    "discount_percent" DECIMAL(7,4),
    "rate" DECIMAL(14,2),
    "free_qty" DECIMAL(12,3),
    "valid_from" DATE,
    "valid_upto" DATE,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pricing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "price_lists_company_id_kind_is_active_idx" ON "price_lists"("company_id", "kind", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "price_lists_company_id_name_key" ON "price_lists"("company_id", "name");

-- CreateIndex
CREATE INDEX "item_prices_price_list_id_product_id_idx" ON "item_prices"("price_list_id", "product_id");

-- CreateIndex
CREATE INDEX "item_prices_company_id_idx" ON "item_prices"("company_id");

-- CreateIndex
CREATE INDEX "pricing_rules_company_id_kind_is_active_idx" ON "pricing_rules"("company_id", "kind", "is_active");

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One effect per rule, matching its scope; sensible ranges.
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_one_effect" CHECK (
  (("discount_percent" IS NOT NULL)::int + ("rate" IS NOT NULL)::int + ("free_qty" IS NOT NULL)::int) = 1
);
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_effect_range" CHECK (
  ("discount_percent" IS NULL OR ("discount_percent" > 0 AND "discount_percent" <= 100))
  AND ("rate" IS NULL OR "rate" >= 0)
  AND ("free_qty" IS NULL OR "free_qty" > 0)
);
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_scope_target" CHECK (
  ("scope" <> 'PRODUCT' OR "product_id" IS NOT NULL)
  AND ("scope" <> 'CATEGORY' OR "category" IS NOT NULL)
  AND ("scope" <> 'BRAND' OR "brand" IS NOT NULL)
);
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_slabs" CHECK (
  ("min_qty" IS NULL OR "max_qty" IS NULL OR "min_qty" <= "max_qty")
  AND ("min_amount" IS NULL OR "max_amount" IS NULL OR "min_amount" <= "max_amount")
  AND ("valid_from" IS NULL OR "valid_upto" IS NULL OR "valid_from" <= "valid_upto")
);
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_valid" CHECK (
  "rate" >= 0 AND ("valid_from" IS NULL OR "valid_upto" IS NULL OR "valid_from" <= "valid_upto")
);
-- A list is the company default, a shop's or one customer's, never two of these.
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_one_scope" CHECK (
  NOT ("shop_id" IS NOT NULL AND "customer_id" IS NOT NULL)
  AND (NOT "is_default" OR ("shop_id" IS NULL AND "customer_id" IS NULL))
);

-- Tenant data: a company sees only its own rows.
ALTER TABLE "price_lists" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_price_lists_company ON "price_lists"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "price_lists" FORCE ROW LEVEL SECURITY;
ALTER TABLE "item_prices" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_item_prices_company ON "item_prices"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "item_prices" FORCE ROW LEVEL SECURITY;
ALTER TABLE "pricing_rules" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_pricing_rules_company ON "pricing_rules"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "pricing_rules" FORCE ROW LEVEL SECURITY;
