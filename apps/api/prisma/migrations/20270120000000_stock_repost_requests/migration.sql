-- B3.6: stock revaluation after earlier-dated entries.
-- A new TransactionType value (REVALUATION: a value-only adjusting row), a new table with forced row-level security
-- and an enum, and a new AFTER INSERT trigger on stock_ledger. A movement with a quantity dated before a later
-- movement of the same shop and product queues (or widens) one PENDING repost request for the pair. It runs inside
-- the ledger insert's advisory lock, so two posts cannot both create one. Nothing else in the ledger changes; the
-- repost job posts adjusting rows and never rewrites existing ones.
-- Backup: pg_dump -t stock_ledger -t stock_summary -t cost_layers before applying.
-- Rollback: DROP TRIGGER trg_stock_ledger_repost ON stock_ledger; DROP FUNCTION trg_stock_ledger_repost();
-- DROP TABLE stock_repost_requests; DROP TYPE "StockRepostStatus". The REVALUATION enum value stays (Postgres cannot
-- drop one); rows already posted with it remain valid value-only adjustments.

-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE 'REVALUATION';

-- CreateEnum
CREATE TYPE "StockRepostStatus" AS ENUM ('PENDING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "stock_repost_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "status" "StockRepostStatus" NOT NULL DEFAULT 'PENDING',
    "difference" DECIMAL(16,2),
    "error" TEXT,
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_repost_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_repost_requests_company_id_status_idx" ON "stock_repost_requests"("company_id", "status");

-- CreateIndex
CREATE INDEX "stock_repost_requests_shop_id_product_id_status_idx" ON "stock_repost_requests"("shop_id", "product_id", "status");

-- AddForeignKey
ALTER TABLE "stock_repost_requests" ADD CONSTRAINT "stock_repost_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_repost_requests" ADD CONSTRAINT "stock_repost_requests_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_repost_requests" ADD CONSTRAINT "stock_repost_requests_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_repost_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_stock_repost_requests_company ON "stock_repost_requests"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "stock_repost_requests" FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION trg_stock_ledger_repost()
RETURNS TRIGGER AS $$
DECLARE
  cid uuid;
BEGIN
  -- Value-only rows (landed cost, revaluations) are applied when posted and never queue a repost.
  IF NEW.transaction_type::text = 'REVALUATION' OR (COALESCE(NEW.in_qty, 0) = 0 AND COALESCE(NEW.out_qty, 0) = 0) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM stock_ledger
    WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id AND transaction_date > NEW.transaction_date
      AND (in_qty <> 0 OR out_qty <> 0)
  ) THEN
    RETURN NEW;
  END IF;
  UPDATE stock_repost_requests
     SET from_date = LEAST(from_date, NEW.transaction_date), updated_at = now()
   WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id AND status = 'PENDING';
  IF NOT FOUND THEN
    SELECT company_id INTO cid FROM shops WHERE id = NEW.shop_id;
    IF cid IS NOT NULL THEN
      INSERT INTO stock_repost_requests (id, company_id, shop_id, product_id, from_date, status, updated_at)
      VALUES (gen_random_uuid(), cid, NEW.shop_id, NEW.product_id, NEW.transaction_date, 'PENDING', now());
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_ledger_repost
  AFTER INSERT ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION trg_stock_ledger_repost();
