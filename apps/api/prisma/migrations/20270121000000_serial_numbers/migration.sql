-- B3.7a: serial numbers (module `serials`, off by default).
-- Two new tables with forced row-level security and an enum; products gain is_serialised (default false, so no
-- product changes behaviour) and warranty_months; goods receipt lines gain serial_numbers (default empty).
-- Backup: pg_dump -t products -t goods_receipt_items before applying.
-- Rollback: DROP TABLE serial_number_events; DROP TABLE serial_numbers; DROP TYPE "SerialNumberStatus";
-- ALTER TABLE goods_receipt_items DROP COLUMN serial_numbers;
-- ALTER TABLE products DROP COLUMN is_serialised, DROP COLUMN warranty_months;

-- CreateEnum
CREATE TYPE "SerialNumberStatus" AS ENUM ('IN_STOCK', 'SOLD', 'RETURNED', 'SCRAPPED');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "is_serialised" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "warranty_months" INTEGER;

-- AlterTable
ALTER TABLE "goods_receipt_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "serial_numbers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "storage_location_id" UUID,
    "serial" VARCHAR(100) NOT NULL,
    "status" "SerialNumberStatus" NOT NULL DEFAULT 'IN_STOCK',
    "gr_item_id" UUID,
    "warranty_end" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "serial_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "serial_number_events" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "serial_number_id" UUID NOT NULL,
    "event" VARCHAR(30) NOT NULL,
    "status" "SerialNumberStatus" NOT NULL,
    "shop_id" UUID,
    "document_type" VARCHAR(40),
    "document_id" UUID,
    "document_number" VARCHAR(60),
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "serial_number_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "serial_numbers_company_id_product_id_serial_key" ON "serial_numbers"("company_id", "product_id", "serial");

-- CreateIndex
CREATE INDEX "serial_numbers_company_id_status_idx" ON "serial_numbers"("company_id", "status");

-- CreateIndex
CREATE INDEX "serial_numbers_shop_id_product_id_status_idx" ON "serial_numbers"("shop_id", "product_id", "status");

-- CreateIndex
CREATE INDEX "serial_numbers_gr_item_id_idx" ON "serial_numbers"("gr_item_id");

-- CreateIndex
CREATE INDEX "serial_number_events_serial_number_id_created_at_idx" ON "serial_number_events"("serial_number_id", "created_at");

-- AddForeignKey
ALTER TABLE "serial_numbers" ADD CONSTRAINT "serial_numbers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serial_numbers" ADD CONSTRAINT "serial_numbers_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serial_numbers" ADD CONSTRAINT "serial_numbers_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serial_numbers" ADD CONSTRAINT "serial_numbers_storage_location_id_fkey" FOREIGN KEY ("storage_location_id") REFERENCES "storage_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serial_numbers" ADD CONSTRAINT "serial_numbers_gr_item_id_fkey" FOREIGN KEY ("gr_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serial_number_events" ADD CONSTRAINT "serial_number_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serial_number_events" ADD CONSTRAINT "serial_number_events_serial_number_id_fkey" FOREIGN KEY ("serial_number_id") REFERENCES "serial_numbers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "serial_numbers" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_serial_numbers_company ON "serial_numbers"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "serial_numbers" FORCE ROW LEVEL SECURITY;

ALTER TABLE "serial_number_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_serial_number_events_company ON "serial_number_events"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "serial_number_events" FORCE ROW LEVEL SECURITY;
