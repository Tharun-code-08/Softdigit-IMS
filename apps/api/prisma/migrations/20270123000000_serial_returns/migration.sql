-- B3.7c: returns and damage by serial (serials module).
-- Customer return lines, supplier return lines and damaged-stock records carry the serials they move (default
-- empty). Nothing changes for products that are not serialised or with the module off.
-- Backup: pg_dump -t customer_return_items -t supplier_return_items -t damaged_stock before applying.
-- Rollback: ALTER TABLE customer_return_items DROP COLUMN serial_numbers;
-- ALTER TABLE supplier_return_items DROP COLUMN serial_numbers; ALTER TABLE damaged_stock DROP COLUMN serial_numbers;

-- AlterTable
ALTER TABLE "customer_return_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "supplier_return_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "damaged_stock" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];
