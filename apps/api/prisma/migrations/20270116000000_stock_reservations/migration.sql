-- B3.5a: stock reservations for confirmed sales orders (dispatch module, off by default).
-- A new table with forced row-level security, an enum, a reserved_qty column on stock_summary (default 0, so nothing
-- is reserved until the module is used), and a change to the stock ledger BEFORE INSERT trigger: an outflow may not
-- take current_stock below reserved_qty (RESERVED_STOCK_DB), besides below zero as before. With nothing reserved the
-- check is the same as today's.
-- Rollback: re-run trg_stock_ledger_before_insert from 20261124100000_stock_balance_order, then drop
-- stock_reservations, the enum and stock_summary.reserved_qty.

-- CreateEnum
CREATE TYPE "StockReservationStatus" AS ENUM ('OPEN', 'RELEASED');

-- AlterTable
ALTER TABLE "stock_summary" ADD COLUMN     "reserved_qty" DECIMAL(12,3) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "stock_reservations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "sales_order_id" UUID NOT NULL,
    "sales_order_item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "reserved_quantity" DECIMAL(12,3) NOT NULL,
    "status" "StockReservationStatus" NOT NULL DEFAULT 'OPEN',
    "released_at" TIMESTAMPTZ(6),
    "release_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_reservations_sales_order_item_id_key" ON "stock_reservations"("sales_order_item_id");

-- CreateIndex
CREATE INDEX "stock_reservations_company_id_status_idx" ON "stock_reservations"("company_id", "status");

-- CreateIndex
CREATE INDEX "stock_reservations_shop_id_product_id_status_idx" ON "stock_reservations"("shop_id", "product_id", "status");

-- CreateIndex
CREATE INDEX "stock_reservations_sales_order_id_idx" ON "stock_reservations"("sales_order_id");

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_order_header"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_sales_order_item_id_fkey" FOREIGN KEY ("sales_order_item_id") REFERENCES "sales_order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION trg_stock_ledger_before_insert()
RETURNS TRIGGER AS $$
DECLARE
  prev numeric(12,3);
  held numeric(12,3);
  projected numeric(12,3);
BEGIN
  -- Serialize concurrent ledger inserts on the same (shop, product) for the
  -- duration of the calling transaction. Both BEFORE and AFTER triggers run
  -- inside the lock window so balance computation and summary upsert are safe.
  PERFORM pg_advisory_xact_lock(hashtext(NEW.shop_id::text || ':' || NEW.product_id::text));

  IF NEW.out_qty > 0 THEN
    SELECT current_stock, reserved_qty INTO prev, held
    FROM stock_summary
    WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id;

    projected := COALESCE(prev, 0) + COALESCE(NEW.in_qty, 0) - COALESCE(NEW.out_qty, 0);
    IF projected < 0 THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK_DB' USING ERRCODE = 'P0001';
    END IF;
    -- B3.5a: stock reserved for confirmed sales orders stays (a fulfilment releases its own reservation first).
    IF projected < COALESCE(held, 0) THEN
      RAISE EXCEPTION 'RESERVED_STOCK_DB' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE "stock_reservations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_stock_reservations_company ON "stock_reservations"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "stock_reservations" FORCE ROW LEVEL SECURITY;
