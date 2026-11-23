-- B2.2: customer groups, territories and sales persons (module crm-groups). Customers get a group,
-- territory and sales person; sales orders and invoices name a sales person; price lists and pricing
-- rules can target a customer group. Every new column is nullable, so no table is rewritten.
-- Rollback: drop the three tables and the new columns (customer_group_id, territory_id,
-- sales_person_id on customers; sales_person_id on sales_order_header and invoice_header;
-- customer_group_id on price_lists and pricing_rules), and restore price_lists_one_scope as in
-- 20261231800000_pricing.

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "customer_group_id" UUID,
ADD COLUMN     "sales_person_id" UUID,
ADD COLUMN     "territory_id" UUID;

-- AlterTable
ALTER TABLE "invoice_header" ADD COLUMN     "sales_person_id" UUID;

-- AlterTable
ALTER TABLE "price_lists" ADD COLUMN     "customer_group_id" UUID;

-- AlterTable
ALTER TABLE "pricing_rules" ADD COLUMN     "customer_group_id" UUID;

-- AlterTable
ALTER TABLE "sales_order_header" ADD COLUMN     "sales_person_id" UUID;

-- CreateTable
CREATE TABLE "customer_groups" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "is_group" BOOLEAN NOT NULL DEFAULT false,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "territories" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "is_group" BOOLEAN NOT NULL DEFAULT false,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "territories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_persons" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "is_group" BOOLEAN NOT NULL DEFAULT false,
    "user_id" UUID,
    "commission_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_persons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_groups_company_id_parent_id_idx" ON "customer_groups"("company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_groups_company_id_name_key" ON "customer_groups"("company_id", "name");

-- CreateIndex
CREATE INDEX "territories_company_id_parent_id_idx" ON "territories"("company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "territories_company_id_name_key" ON "territories"("company_id", "name");

-- CreateIndex
CREATE INDEX "sales_persons_company_id_parent_id_idx" ON "sales_persons"("company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_persons_company_id_name_key" ON "sales_persons"("company_id", "name");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_customer_group_id_fkey" FOREIGN KEY ("customer_group_id") REFERENCES "customer_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_sales_person_id_fkey" FOREIGN KEY ("sales_person_id") REFERENCES "sales_persons"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

-- AddForeignKey
ALTER TABLE "sales_order_header" ADD CONSTRAINT "sales_order_header_sales_person_id_fkey" FOREIGN KEY ("sales_person_id") REFERENCES "sales_persons"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

-- AddForeignKey
ALTER TABLE "invoice_header" ADD CONSTRAINT "invoice_header_sales_person_id_fkey" FOREIGN KEY ("sales_person_id") REFERENCES "sales_persons"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_customer_group_id_fkey" FOREIGN KEY ("customer_group_id") REFERENCES "customer_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

-- AddForeignKey
ALTER TABLE "customer_groups" ADD CONSTRAINT "customer_groups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_groups" ADD CONSTRAINT "customer_groups_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "customer_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "territories" ADD CONSTRAINT "territories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "territories" ADD CONSTRAINT "territories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "territories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_persons" ADD CONSTRAINT "sales_persons_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_persons" ADD CONSTRAINT "sales_persons_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "sales_persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_persons" ADD CONSTRAINT "sales_persons_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_customer_group_id_fkey" FOREIGN KEY ("customer_group_id") REFERENCES "customer_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

-- Foreign keys checked against existing rows (all null), after the locks of adding them.
ALTER TABLE "customers" VALIDATE CONSTRAINT "customers_customer_group_id_fkey";
ALTER TABLE "customers" VALIDATE CONSTRAINT "customers_territory_id_fkey";
ALTER TABLE "customers" VALIDATE CONSTRAINT "customers_sales_person_id_fkey";
ALTER TABLE "sales_order_header" VALIDATE CONSTRAINT "sales_order_header_sales_person_id_fkey";
ALTER TABLE "invoice_header" VALIDATE CONSTRAINT "invoice_header_sales_person_id_fkey";
ALTER TABLE "price_lists" VALIDATE CONSTRAINT "price_lists_customer_group_id_fkey";
ALTER TABLE "pricing_rules" VALIDATE CONSTRAINT "pricing_rules_customer_group_id_fkey";

-- A price list is for at most one of: a shop, a customer, a customer group. The default is for none.
ALTER TABLE "price_lists" DROP CONSTRAINT "price_lists_one_scope";
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_one_scope" CHECK (
  (("shop_id" IS NOT NULL)::int + ("customer_id" IS NOT NULL)::int + ("customer_group_id" IS NOT NULL)::int) <= 1
  AND (NOT "is_default" OR ("shop_id" IS NULL AND "customer_id" IS NULL AND "customer_group_id" IS NULL))
);
-- A rule names a customer or a customer group, not both.
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_one_party" CHECK (NOT ("customer_id" IS NOT NULL AND "customer_group_id" IS NOT NULL));
-- A tree node is not its own parent (deeper cycles are refused by the API).
ALTER TABLE "customer_groups" ADD CONSTRAINT "customer_groups_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "territories" ADD CONSTRAINT "territories_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "sales_persons" ADD CONSTRAINT "sales_persons_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "sales_persons" ADD CONSTRAINT "sales_persons_commission_range" CHECK ("commission_rate" >= 0 AND "commission_rate" <= 100);

ALTER TABLE "customer_groups" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_customer_groups_company ON "customer_groups"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "customer_groups" FORCE ROW LEVEL SECURITY;

ALTER TABLE "territories" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_territories_company ON "territories"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "territories" FORCE ROW LEVEL SECURITY;

ALTER TABLE "sales_persons" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_sales_persons_company ON "sales_persons"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "sales_persons" FORCE ROW LEVEL SECURITY;
