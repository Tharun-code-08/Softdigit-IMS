-- B3.2a: item variants. Attributes (Size, Colour) and their values, a template product's flag, and each
-- variant's link to its template with its value for each attribute. Three new tables and two columns on products
-- (a flag with a default and a nullable link, no rewrite, no backfill: every existing product is neither).
-- Rollback: drop product_variant_values, product_attribute_values and product_attributes, then the
-- products.template_id foreign key and the is_template and template_id columns.

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "is_template" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "template_id" UUID;

-- CreateTable
CREATE TABLE "product_attributes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_attribute_values" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_attribute_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_variant_values" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "value_id" UUID NOT NULL,

    CONSTRAINT "product_variant_values_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_attributes_company_id_name_key" ON "product_attributes"("company_id", "name");

-- CreateIndex
CREATE INDEX "product_attribute_values_company_id_idx" ON "product_attribute_values"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_attribute_values_attribute_id_value_key" ON "product_attribute_values"("attribute_id", "value");

-- CreateIndex
CREATE INDEX "product_variant_values_company_id_idx" ON "product_variant_values"("company_id");

-- CreateIndex
CREATE INDEX "product_variant_values_value_id_idx" ON "product_variant_values"("value_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_variant_values_product_id_attribute_id_key" ON "product_variant_values"("product_id", "attribute_id");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_attributes" ADD CONSTRAINT "product_attributes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_attribute_values" ADD CONSTRAINT "product_attribute_values_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_attribute_values" ADD CONSTRAINT "product_attribute_values_attribute_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "product_attributes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variant_values" ADD CONSTRAINT "product_variant_values_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variant_values" ADD CONSTRAINT "product_variant_values_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variant_values" ADD CONSTRAINT "product_variant_values_attribute_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "product_attributes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variant_values" ADD CONSTRAINT "product_variant_values_value_id_fkey" FOREIGN KEY ("value_id") REFERENCES "product_attribute_values"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "product_attributes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_product_attributes_company ON "product_attributes"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "product_attributes" FORCE ROW LEVEL SECURITY;

ALTER TABLE "product_attribute_values" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_product_attribute_values_company ON "product_attribute_values"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "product_attribute_values" FORCE ROW LEVEL SECURITY;

ALTER TABLE "product_variant_values" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_product_variant_values_company ON "product_variant_values"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "product_variant_values" FORCE ROW LEVEL SECURITY;
