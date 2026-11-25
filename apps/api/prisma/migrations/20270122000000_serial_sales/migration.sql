-- B3.7b: selling serialised products (serials module).
-- Sales order lines and delivery note lines carry the serials they shipped (default empty); a serial records the
-- customer it was sold to and the day. Nothing changes for products that are not serialised or with the module off.
-- Backup: pg_dump -t sales_order_items -t delivery_note_items -t serial_numbers before applying.
-- Rollback: ALTER TABLE serial_numbers DROP COLUMN customer_id, DROP COLUMN sold_on;
-- ALTER TABLE delivery_note_items DROP COLUMN serial_numbers; ALTER TABLE sales_order_items DROP COLUMN serial_numbers;

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "delivery_note_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "serial_numbers" ADD COLUMN     "customer_id" UUID,
ADD COLUMN     "sold_on" DATE;

-- CreateIndex
CREATE INDEX "serial_numbers_customer_id_idx" ON "serial_numbers"("customer_id");

-- AddForeignKey
ALTER TABLE "serial_numbers" ADD CONSTRAINT "serial_numbers_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
