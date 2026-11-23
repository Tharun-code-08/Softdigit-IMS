-- B4a: POS profiles (a till's price list, payment methods, default customer and receipt format).
-- A new table and enum only. Rollback: drop pos_profiles and the PosReceiptFormat type.

-- CreateEnum
CREATE TYPE "PosReceiptFormat" AS ENUM ('A4', 'THERMAL_80', 'THERMAL_58');

-- CreateTable
CREATE TABLE "pos_profiles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_list_id" UUID,
    "payment_methods" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "default_customer_id" UUID,
    "receipt_format" "PosReceiptFormat" NOT NULL DEFAULT 'THERMAL_80',
    "receipt_footer" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pos_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_profiles_company_id_idx" ON "pos_profiles"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_profiles_shop_id_name_key" ON "pos_profiles"("shop_id", "name");

-- AddForeignKey
ALTER TABLE "pos_profiles" ADD CONSTRAINT "pos_profiles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_profiles" ADD CONSTRAINT "pos_profiles_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_profiles" ADD CONSTRAINT "pos_profiles_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_profiles" ADD CONSTRAINT "pos_profiles_default_customer_id_fkey" FOREIGN KEY ("default_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "pos_profiles" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_pos_profiles_company ON "pos_profiles"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "pos_profiles" FORCE ROW LEVEL SECURITY;
