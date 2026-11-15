-- Stock balances follow the order movements are recorded in, not their document dates.
--
-- Both stock_ledger triggers took the balance before a movement from the ledger row with the latest
-- transaction_date. A movement dated before that row (a goods receipt entered with yesterday's date; a
-- fulfilment dated by the UTC date while the day's other documents carry the tenant's date, between midnight
-- and 05:30 IST) got the right balance itself, but the next movement started again from the later-dated row:
-- the earlier movement's quantity dropped out of stock_summary.current_stock, and the oversell check ran
-- against that stale balance.
--
-- The balance now comes from stock_summary.current_stock, which these triggers keep under the per-(shop,
-- product) advisory lock: the running total in the order movements are recorded, whatever their dates, so
-- current_stock stays equal to the sum of the ledger (what scripts/verify-inventory.ts checks). Stock value
-- already worked this way. Quantities already off are left as they are: the triggers continue from them.

CREATE OR REPLACE FUNCTION trg_stock_ledger_before_insert()
RETURNS TRIGGER AS $$
DECLARE
  prev numeric(12,3);
  projected numeric(12,3);
BEGIN
  -- Serialize concurrent ledger inserts on the same (shop, product) for the
  -- duration of the calling transaction. Both BEFORE and AFTER triggers run
  -- inside the lock window so balance computation and summary upsert are safe.
  PERFORM pg_advisory_xact_lock(hashtext(NEW.shop_id::text || ':' || NEW.product_id::text));

  IF NEW.out_qty > 0 THEN
    SELECT current_stock INTO prev
    FROM stock_summary
    WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id;

    projected := COALESCE(prev, 0) + COALESCE(NEW.in_qty, 0) - COALESCE(NEW.out_qty, 0);
    IF projected < 0 THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK_DB' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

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
