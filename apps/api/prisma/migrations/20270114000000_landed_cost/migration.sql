-- B3.4a: landed cost vouchers (freight, duty, insurance added to the cost of goods received).
-- Four new tables with forced row-level security, two enums, a new TransactionType value (LANDED_COST), and a change
-- to the stock ledger trigger: a row moving no quantity (a value-only adjustment) now adds its value to the stock
-- value. Before, such a row would have subtracted it; none are written today, so existing balances are unchanged.
-- Rollback: drop landed_cost_lines, landed_cost_charges, landed_cost_receipts, landed_cost_vouchers and the two enums,
-- and re-run trg_stock_ledger_after_insert from 20261124100000_stock_balance_order. The TransactionType value can stay
-- (Postgres cannot drop an enum value).

-- CreateEnum
CREATE TYPE "LandedCostStatus" AS ENUM ('DRAFT', 'POSTED');

-- CreateEnum
CREATE TYPE "LandedCostAllocation" AS ENUM ('VALUE', 'QUANTITY');

-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE 'LANDED_COST';

-- CreateTable
CREATE TABLE "landed_cost_vouchers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "voucher_number" TEXT NOT NULL,
    "voucher_date" DATE NOT NULL,
    "allocation" "LandedCostAllocation" NOT NULL DEFAULT 'VALUE',
    "status" "LandedCostStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "created_by" UUID,
    "posted_by" UUID,
    "posted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "landed_cost_vouchers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "landed_cost_receipts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "gr_id" UUID NOT NULL,

    CONSTRAINT "landed_cost_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "landed_cost_charges" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "account_id" UUID,

    CONSTRAINT "landed_cost_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "landed_cost_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "gr_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "stock_amount" DECIMAL(14,2) NOT NULL,
    "cogs_amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "landed_cost_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "landed_cost_vouchers_company_id_status_idx" ON "landed_cost_vouchers"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "landed_cost_vouchers_shop_id_voucher_number_key" ON "landed_cost_vouchers"("shop_id", "voucher_number");

-- CreateIndex
CREATE INDEX "landed_cost_receipts_company_id_idx" ON "landed_cost_receipts"("company_id");

-- CreateIndex
CREATE INDEX "landed_cost_receipts_gr_id_idx" ON "landed_cost_receipts"("gr_id");

-- CreateIndex
CREATE UNIQUE INDEX "landed_cost_receipts_voucher_id_gr_id_key" ON "landed_cost_receipts"("voucher_id", "gr_id");

-- CreateIndex
CREATE INDEX "landed_cost_charges_company_id_idx" ON "landed_cost_charges"("company_id");

-- CreateIndex
CREATE INDEX "landed_cost_charges_voucher_id_idx" ON "landed_cost_charges"("voucher_id");

-- CreateIndex
CREATE INDEX "landed_cost_lines_company_id_idx" ON "landed_cost_lines"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "landed_cost_lines_voucher_id_gr_item_id_key" ON "landed_cost_lines"("voucher_id", "gr_item_id");

-- AddForeignKey
ALTER TABLE "landed_cost_vouchers" ADD CONSTRAINT "landed_cost_vouchers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_vouchers" ADD CONSTRAINT "landed_cost_vouchers_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_receipts" ADD CONSTRAINT "landed_cost_receipts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_receipts" ADD CONSTRAINT "landed_cost_receipts_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "landed_cost_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_receipts" ADD CONSTRAINT "landed_cost_receipts_gr_id_fkey" FOREIGN KEY ("gr_id") REFERENCES "goods_receipt_header"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_charges" ADD CONSTRAINT "landed_cost_charges_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_charges" ADD CONSTRAINT "landed_cost_charges_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "landed_cost_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_charges" ADD CONSTRAINT "landed_cost_charges_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_lines" ADD CONSTRAINT "landed_cost_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_lines" ADD CONSTRAINT "landed_cost_lines_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "landed_cost_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_lines" ADD CONSTRAINT "landed_cost_lines_gr_item_id_fkey" FOREIGN KEY ("gr_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landed_cost_lines" ADD CONSTRAINT "landed_cost_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The stock value follows each movement's value: inflows add it, outflows subtract it, and a value-only row (no
-- quantity either way, e.g. a landed cost) adds it, signed as written.
CREATE OR REPLACE FUNCTION trg_stock_ledger_after_insert()
RETURNS TRIGGER AS $$
DECLARE
  prev numeric(12,3);
  new_bal numeric(12,3);
  signed_value numeric(16,2);
BEGIN
  -- The stock on hand before this movement: the running total, in the order movements were recorded.
  SELECT current_stock INTO prev
  FROM stock_summary
  WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id;

  new_bal :=
    COALESCE(prev, 0)
    + COALESCE(NEW.in_qty, 0)
    - COALESCE(NEW.out_qty, 0);

  -- Inflows add their value, outflows subtract it, value-only rows add it. A row with no value
  -- (written by old code) leaves the stock value unchanged.
  signed_value := CASE
    WHEN NEW.value IS NULL THEN 0
    WHEN COALESCE(NEW.in_qty, 0) > 0 THEN NEW.value
    WHEN COALESCE(NEW.out_qty, 0) > 0 THEN -NEW.value
    ELSE NEW.value
  END;

  UPDATE stock_ledger SET balance_qty = new_bal WHERE id = NEW.id;

  INSERT INTO stock_summary (id, shop_id, product_id, current_stock, stock_value, last_movement_at, created_at, updated_at)
  VALUES (gen_random_uuid(), NEW.shop_id, NEW.product_id, new_bal, signed_value, now(), now(), now())
  ON CONFLICT (shop_id, product_id)
  DO UPDATE SET
    current_stock = EXCLUDED.current_stock,
    stock_value = stock_summary.stock_value + EXCLUDED.stock_value,
    last_movement_at = EXCLUDED.last_movement_at,
    updated_at = now();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE "landed_cost_vouchers" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_landed_cost_vouchers_company ON "landed_cost_vouchers"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "landed_cost_vouchers" FORCE ROW LEVEL SECURITY;

ALTER TABLE "landed_cost_receipts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_landed_cost_receipts_company ON "landed_cost_receipts"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "landed_cost_receipts" FORCE ROW LEVEL SECURITY;

ALTER TABLE "landed_cost_charges" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_landed_cost_charges_company ON "landed_cost_charges"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "landed_cost_charges" FORCE ROW LEVEL SECURITY;

ALTER TABLE "landed_cost_lines" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_landed_cost_lines_company ON "landed_cost_lines"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "landed_cost_lines" FORCE ROW LEVEL SECURITY;
