-- B3.7d: goods issues, stock transfers and stocktakes by serial (serials module).
-- A new SerialNumberStatus value (ISSUED: issued for use, not sold or scrapped), and goods issue lines, stock
-- transfer lines and stocktake lines carry the serials they move (default empty). Nothing changes for products that
-- are not serialised or with the module off.
-- Backup: pg_dump -t goods_issue_items -t stock_transfer_items -t stock_count_items before applying.
-- Rollback: ALTER TABLE goods_issue_items DROP COLUMN serial_numbers; ALTER TABLE stock_transfer_items DROP COLUMN
-- serial_numbers; ALTER TABLE stock_count_items DROP COLUMN serial_numbers. The ISSUED value stays (Postgres cannot
-- drop an enum value); serials already ISSUED keep it.

-- AlterEnum
ALTER TYPE "SerialNumberStatus" ADD VALUE 'ISSUED';

-- AlterTable
ALTER TABLE "goods_issue_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "stock_transfer_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "stock_count_items" ADD COLUMN     "serial_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[];
