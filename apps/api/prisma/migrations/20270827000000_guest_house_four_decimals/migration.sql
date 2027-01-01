-- The Guest house template takes quantities, rates and prices to four decimals. Until now the columns kept three decimals of
-- a quantity and two of a rate, whatever was typed. They are widened here, and a trigger keeps the old rounding for every
-- company that is not on that template, so nothing changes for them.
-- Amounts (line values, totals, tax, cash) stay at two decimals for everybody.
-- Changing a column's scale rewrites its table under a lock: release at a quiet time.
-- Rollback: dropping the triggers below lets every company use four decimals; the wider columns can stay.

-- Rounds the columns named in the trigger ('column:decimals') as the old column types did. Work with no company in the
-- session (jobs for all companies) is left alone: it moves values that were rounded when they were entered.
CREATE OR REPLACE FUNCTION keep_standard_decimals() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  company text := NULLIF(current_setting('app.current_company_id', true), '');
  entered jsonb;
  rounded jsonb := '{}'::jsonb;
  col text;
  places int;
  val numeric;
BEGIN
  IF company IS NULL OR EXISTS (
    SELECT 1 FROM company_settings
    WHERE company_id = company::uuid AND key = 'business.template' AND btrim(value) = 'guest-house'
  ) THEN
    RETURN NEW;
  END IF;
  entered := to_jsonb(NEW);
  FOR i IN 0 .. TG_NARGS - 1 LOOP
    col := split_part(TG_ARGV[i], ':', 1);
    places := split_part(TG_ARGV[i], ':', 2)::int;
    val := (entered ->> col)::numeric;
    IF val <> round(val, places) THEN
      rounded := rounded || jsonb_build_object(col, round(val, places));
    END IF;
  END LOOP;
  IF rounded <> '{}'::jsonb THEN
    NEW := jsonb_populate_record(NEW, rounded);
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "products"
  ALTER COLUMN "purchase_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "selling_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "mrp" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "products";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF purchase_price, selling_price, mrp ON "products"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('purchase_price:2', 'selling_price:2', 'mrp:2');

ALTER TABLE "product_plants"
  ALTER COLUMN "opening_stock" TYPE DECIMAL(14,4),
  ALTER COLUMN "min_stock_level" TYPE DECIMAL(14,4),
  ALTER COLUMN "max_stock_level" TYPE DECIMAL(14,4),
  ALTER COLUMN "reorder_qty" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "product_plants";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF opening_stock, min_stock_level, max_stock_level, reorder_qty ON "product_plants"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('opening_stock:3', 'min_stock_level:3', 'max_stock_level:3', 'reorder_qty:3');

ALTER TABLE "product_price_updates"
  ALTER COLUMN "old_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "new_price" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "product_price_updates";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF old_price, new_price ON "product_price_updates"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('old_price:2', 'new_price:2');

ALTER TABLE "purchase_order_items"
  ALTER COLUMN "current_stock" TYPE DECIMAL(14,4),
  ALTER COLUMN "min_stock" TYPE DECIMAL(14,4),
  ALTER COLUMN "suggested_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "order_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "rate" TYPE DECIMAL(14,4),
  ALTER COLUMN "entry_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "purchase_order_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF current_stock, min_stock, suggested_qty, order_qty, rate, entry_quantity ON "purchase_order_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('current_stock:3', 'min_stock:3', 'suggested_qty:3', 'order_qty:3', 'rate:2', 'entry_quantity:3');

ALTER TABLE "goods_receipt_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "purchase_rate" TYPE DECIMAL(14,4),
  ALTER COLUMN "entry_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "goods_receipt_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, purchase_rate, entry_quantity ON "goods_receipt_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'purchase_rate:2', 'entry_quantity:3');

ALTER TABLE "goods_issue_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "available_stock_snapshot" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "goods_issue_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, available_stock_snapshot ON "goods_issue_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'available_stock_snapshot:3');

ALTER TABLE "goods_issue_item_lots"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "goods_issue_item_lots";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity ON "goods_issue_item_lots"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3');

ALTER TABLE "goods_issue_return_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "goods_issue_return_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity ON "goods_issue_return_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3');

ALTER TABLE "stock_transfer_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_transfer_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity ON "stock_transfer_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3');

ALTER TABLE "stock_transfer_item_lots"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_transfer_item_lots";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity ON "stock_transfer_item_lots"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3');

ALTER TABLE "damaged_stock"
  ALTER COLUMN "damaged_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "damaged_stock";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF damaged_quantity ON "damaged_stock"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('damaged_quantity:3');

ALTER TABLE "inventory_lots"
  ALTER COLUMN "qty_received" TYPE DECIMAL(14,4),
  ALTER COLUMN "qty_on_hand" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "inventory_lots";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF qty_received, qty_on_hand ON "inventory_lots"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('qty_received:3', 'qty_on_hand:3');

ALTER TABLE "cost_layers"
  ALTER COLUMN "qty_remaining" TYPE DECIMAL(14,4),
  ALTER COLUMN "qty_original" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "cost_layers";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF qty_remaining, qty_original ON "cost_layers"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('qty_remaining:3', 'qty_original:3');

ALTER TABLE "stock_ledger"
  ALTER COLUMN "in_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "out_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "balance_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_rate" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_ledger";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF in_qty, out_qty, balance_qty, unit_rate ON "stock_ledger"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('in_qty:3', 'out_qty:3', 'balance_qty:3', 'unit_rate:2');

ALTER TABLE "stock_summary"
  ALTER COLUMN "current_stock" TYPE DECIMAL(14,4),
  ALTER COLUMN "reserved_qty" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_summary";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF current_stock, reserved_qty ON "stock_summary"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('current_stock:3', 'reserved_qty:3');

ALTER TABLE "stock_reservations"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "reserved_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_reservations";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, reserved_quantity ON "stock_reservations"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'reserved_quantity:3');

ALTER TABLE "stock_count_items"
  ALTER COLUMN "counted_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "expected_qty" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_count_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF counted_qty, expected_qty ON "stock_count_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('counted_qty:3', 'expected_qty:3');

ALTER TABLE "stock_count_recounts"
  ALTER COLUMN "counted_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "expected_qty" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "stock_count_recounts";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF counted_qty, expected_qty ON "stock_count_recounts"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('counted_qty:3', 'expected_qty:3');

ALTER TABLE "sales_order_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "shipped_qty" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "suggested_rate" TYPE DECIMAL(14,4),
  ALTER COLUMN "entry_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "sales_order_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, shipped_qty, unit_price, suggested_rate, entry_quantity ON "sales_order_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'shipped_qty:3', 'unit_price:2', 'suggested_rate:2', 'entry_quantity:3');

ALTER TABLE "delivery_note_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "delivery_note_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity ON "delivery_note_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3');

ALTER TABLE "invoice_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "suggested_rate" TYPE DECIMAL(14,4),
  ALTER COLUMN "entry_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "invoice_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, unit_price, suggested_rate, entry_quantity ON "invoice_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'unit_price:2', 'suggested_rate:2', 'entry_quantity:3');

ALTER TABLE "sales_quote_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "suggested_rate" TYPE DECIMAL(14,4),
  ALTER COLUMN "entry_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "sales_quote_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, unit_price, suggested_rate, entry_quantity ON "sales_quote_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'unit_price:2', 'suggested_rate:2', 'entry_quantity:3');

ALTER TABLE "credit_note_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "credit_note_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity ON "credit_note_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3');

ALTER TABLE "customer_return_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_price" TYPE DECIMAL(14,4),
  ALTER COLUMN "stocked_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "customer_return_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, unit_price, stocked_quantity ON "customer_return_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'unit_price:2', 'stocked_quantity:3');

ALTER TABLE "supplier_bill_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_cost" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "supplier_bill_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, unit_cost ON "supplier_bill_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'unit_cost:2');

ALTER TABLE "material_request_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(16,4),
  ALTER COLUMN "ordered_quantity" TYPE DECIMAL(16,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "material_request_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, ordered_quantity ON "material_request_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'ordered_quantity:3');

ALTER TABLE "supplier_return_items"
  ALTER COLUMN "quantity" TYPE DECIMAL(14,4),
  ALTER COLUMN "unit_cost" TYPE DECIMAL(14,4),
  ALTER COLUMN "grn_quantity" TYPE DECIMAL(14,4);
DROP TRIGGER IF EXISTS aa_keep_standard_decimals ON "supplier_return_items";
CREATE TRIGGER aa_keep_standard_decimals BEFORE INSERT OR UPDATE OF quantity, unit_cost, grn_quantity ON "supplier_return_items"
  FOR EACH ROW EXECUTE FUNCTION keep_standard_decimals('quantity:3', 'unit_cost:2', 'grn_quantity:3');

-- The stock ledger's own triggers worked in three decimals; the only change in them is numeric(12,3) to numeric(14,4).
CREATE OR REPLACE FUNCTION public.trg_stock_ledger_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  prev numeric(14,4);
  new_bal numeric(14,4);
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
$function$
;

CREATE OR REPLACE FUNCTION public.trg_stock_ledger_before_insert()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  prev numeric(14,4);
  held numeric(14,4);
  projected numeric(14,4);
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
$function$
;
