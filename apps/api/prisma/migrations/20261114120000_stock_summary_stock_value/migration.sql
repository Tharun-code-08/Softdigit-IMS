-- Running stock value per shop and product (accounting roadmap slice 0.2).
--
-- stock_summary.stock_value is the book value of the stock on hand: the
-- running sum of stock_ledger.value (inflows add, outflows subtract). The
-- stock_ledger AFTER INSERT trigger keeps it, in the same statement that
-- keeps current_stock, so the two cannot disagree. Outflows are valued from
-- it (AVERAGE: a proportional share; the last unit out takes what is left),
-- so it reaches exactly zero when the quantity does.
--
-- Additive and backward compatible: old code ignores the column, and the
-- trigger only adds to it.

ALTER TABLE "stock_summary" ADD COLUMN IF NOT EXISTS "stock_value" DECIMAL(16,2) NOT NULL DEFAULT 0;

-- Starting value for stock already on hand: quantity × average cost. Rows
-- with no stock (or no cost) stay at zero.
UPDATE "stock_summary"
SET "stock_value" = ROUND("current_stock" * "avg_cost", 2)
WHERE "current_stock" > 0 AND "avg_cost" > 0 AND "stock_value" = 0;

CREATE OR REPLACE FUNCTION trg_stock_ledger_after_insert()
RETURNS TRIGGER AS $$
DECLARE
  prev numeric(12,3);
  new_bal numeric(12,3);
  signed_value numeric(16,2);
BEGIN
  SELECT COALESCE(balance_qty, 0) INTO prev
  FROM stock_ledger
  WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id AND id <> NEW.id
  ORDER BY transaction_date DESC, created_at DESC, id DESC
  LIMIT 1;

  new_bal :=
    COALESCE(prev, 0)
    + COALESCE(NEW.in_qty, 0)
    - COALESCE(NEW.out_qty, 0);

  -- Inflows add their value, outflows subtract it. A row with no value
  -- (written by old code) leaves the stock value unchanged.
  signed_value := CASE
    WHEN NEW.value IS NULL THEN 0
    WHEN COALESCE(NEW.in_qty, 0) > 0 THEN NEW.value
    ELSE -NEW.value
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
