-- B3.1a: units of measure. A company's units, and the other units a product is bought or sold in with how
-- many stock units one holds. Documents don't use them yet (B3.1b, B3.1c); the stock ledger stays in each
-- product's own unit. Two new tables only. Rollback: drop product_uoms, then uoms.

-- CreateTable
CREATE TABLE "uoms" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" TEXT NOT NULL,
    "whole_number" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "uoms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_uoms" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "uom_id" UUID NOT NULL,
    "factor" DECIMAL(14,6) NOT NULL,
    "is_purchase_default" BOOLEAN NOT NULL DEFAULT false,
    "is_sales_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_uoms_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_uoms_factor_positive" CHECK ("factor" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "uoms_company_id_code_key" ON "uoms"("company_id", "code");

-- CreateIndex
CREATE INDEX "product_uoms_company_id_idx" ON "product_uoms"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_uoms_product_id_uom_id_key" ON "product_uoms"("product_id", "uom_id");

-- AddForeignKey
ALTER TABLE "uoms" ADD CONSTRAINT "uoms_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_uoms" ADD CONSTRAINT "product_uoms_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_uoms" ADD CONSTRAINT "product_uoms_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_uoms" ADD CONSTRAINT "product_uoms_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "uoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "uoms" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_uoms_company ON "uoms"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "uoms" FORCE ROW LEVEL SECURITY;

ALTER TABLE "product_uoms" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_product_uoms_company ON "product_uoms"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "product_uoms" FORCE ROW LEVEL SECURITY;
