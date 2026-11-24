-- B3.4b: purchase orders link to their supplier record. A nullable supplier_id (index, foreign key ON DELETE SET NULL),
-- backfilled where the supplier text matches exactly one live supplier of the order's company by name or code (case
-- and surrounding spaces ignored). The text column stays as it is, so unmatched or ambiguous rows keep working.
-- Rollback: drop the foreign key, index and column (the text is untouched).

-- AlterTable
ALTER TABLE "purchase_order_header" ADD COLUMN     "supplier_id" UUID;

-- CreateIndex
CREATE INDEX "purchase_order_header_supplier_id_idx" ON "purchase_order_header"("supplier_id");

-- AddForeignKey
ALTER TABLE "purchase_order_header" ADD CONSTRAINT "purchase_order_header_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Row-level security is forced on these tables, so the backfill runs unscoped for this session and resets it.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE "purchase_order_header" po
SET "supplier_id" = m.supplier_id
FROM (
  SELECT p.id AS po_id, (array_agg(DISTINCT s.id::text))[1]::uuid AS supplier_id
  FROM "purchase_order_header" p
  JOIN "shops" sh ON sh.id = p.shop_id
  JOIN "suppliers" s ON s.company_id = sh.company_id
    AND s.deleted_at IS NULL
    AND (lower(btrim(s.supplier_name)) = lower(btrim(p.supplier)) OR lower(btrim(s.supplier_code)) = lower(btrim(p.supplier)))
  WHERE p.supplier_id IS NULL
  GROUP BY p.id
  HAVING count(DISTINCT s.id) = 1
) m
WHERE po.id = m.po_id;

SELECT set_config('app.allow_unscoped_access', '', false);
