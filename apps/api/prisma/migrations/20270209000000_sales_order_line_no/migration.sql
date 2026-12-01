-- Sales order lines keep the order they were entered in. All lines of an order are written in one statement and
-- share created_at, so ordering by it left their order to chance (an invoice or delivery could list them shuffled).
ALTER TABLE "sales_order_items" ADD COLUMN "line_no" INTEGER;

-- The table forces row-level security: the backfill reads and writes every company's lines.
SELECT set_config('app.allow_unscoped_access', 'true', false);

-- Existing lines: numbered by created_at, then id (lines written together had no recorded order; this fixes one).
UPDATE "sales_order_items" AS i
SET "line_no" = n.rn
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY so_header_id ORDER BY created_at, id) AS rn
  FROM "sales_order_items"
) AS n
WHERE i.id = n.id;

-- Back to scoped access for whatever runs next on this connection.
SELECT set_config('app.allow_unscoped_access', '', false);
