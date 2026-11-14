-- CI runtime DB objects ------------------------------------------------------
-- `prisma db push` materializes the Prisma schema (tables, enums, indexes) but
-- NOT the hand-written PL/pgSQL triggers that live only in migration SQL. The
-- stock-ledger triggers are business-critical (running balance, stock summary
-- upsert, oversell guard), so the integration tests need them. This file holds
-- the CURRENT (latest) definitions and is applied right after `db push`.
--
-- All statements are idempotent (CREATE OR REPLACE / DROP TRIGGER IF EXISTS),
-- so it is safe to run repeatedly.

-- Oversell guard + per-(shop,product) serialization (latest: phase1_data_integrity)
CREATE OR REPLACE FUNCTION trg_stock_ledger_before_insert()
RETURNS TRIGGER AS $$
DECLARE
  prev numeric(12,3);
  projected numeric(12,3);
BEGIN
  -- Serialize concurrent ledger inserts on the same (shop, product) for the
  -- duration of the calling transaction so balance checks cannot race.
  PERFORM pg_advisory_xact_lock(hashtext(NEW.shop_id::text || ':' || NEW.product_id::text));

  IF NEW.out_qty > 0 THEN
    SELECT balance_qty INTO prev
    FROM stock_ledger
    WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id
    ORDER BY transaction_date DESC, created_at DESC, id DESC
    LIMIT 1;

    projected := COALESCE(prev, 0) + COALESCE(NEW.in_qty, 0) - COALESCE(NEW.out_qty, 0);
    IF projected < 0 THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK_DB' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_negative_check ON stock_ledger;
CREATE TRIGGER trg_stock_negative_check
BEFORE INSERT ON stock_ledger
FOR EACH ROW
EXECUTE PROCEDURE trg_stock_ledger_before_insert();

-- Running balance, running stock value + stock_summary upsert (latest: stock_summary_stock_value)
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

  -- Inflows add their value, outflows subtract it; a row with no value leaves it unchanged.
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

DROP TRIGGER IF EXISTS trg_stock_ledger_after_insert ON stock_ledger;
CREATE TRIGGER trg_stock_ledger_after_insert
AFTER INSERT ON stock_ledger
FOR EACH ROW
EXECUTE PROCEDURE trg_stock_ledger_after_insert();

-- General ledger guarantees (latest: general_ledger)
-- General ledger guarantees (accounting roadmap slice 1.3). Every error message
-- starts with a stable ACCOUNTING_* code the API maps to a readable response.

-- Ledger rows are history: never edited, never removed one by one. Changes are
-- allowed only as the FK cascade from deleting the company (inside the RI
-- trigger, so pg_trigger_depth() > 1).
CREATE OR REPLACE FUNCTION gl_ledger_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'UPDATE') AND pg_trigger_depth() > 1 THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'ACCOUNTING_LEDGER_IMMUTABLE: % rows cannot be changed (% rejected); post a reversing voucher instead', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS gl_vouchers_immutable ON "gl_vouchers";
CREATE TRIGGER gl_vouchers_immutable BEFORE UPDATE OR DELETE ON "gl_vouchers"
  FOR EACH ROW EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_vouchers_no_truncate ON "gl_vouchers";
CREATE TRIGGER gl_vouchers_no_truncate BEFORE TRUNCATE ON "gl_vouchers"
  FOR EACH STATEMENT EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_entries_immutable ON "gl_entries";
CREATE TRIGGER gl_entries_immutable BEFORE UPDATE OR DELETE ON "gl_entries"
  FOR EACH ROW EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_entries_no_truncate ON "gl_entries";
CREATE TRIGGER gl_entries_no_truncate BEFORE TRUNCATE ON "gl_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION gl_ledger_immutable();

-- A voucher must be dated in an open period of its company, and (once the
-- books are active) on or after the books start, except opening balances.
-- Its period is recorded, and its creating transaction is stamped by the
-- database, never by the caller.
CREATE OR REPLACE FUNCTION gl_voucher_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  period_row record;
  books_start date;
BEGIN
  NEW.created_txid := txid_current();

  SELECT p.id, p.status, p.name INTO period_row
  FROM accounting_periods p
  WHERE p.company_id = NEW.company_id
    AND NEW.posting_date BETWEEN p.start_date AND p.end_date
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNTING_NO_PERIOD: no accounting period covers %; add the fiscal year first', NEW.posting_date
      USING ERRCODE = 'P0001';
  END IF;
  IF period_row.status <> 'OPEN' THEN
    RAISE EXCEPTION 'ACCOUNTING_PERIOD_NOT_OPEN: % is %; nothing can be posted in it', period_row.name, lower(period_row.status::text)
      USING ERRCODE = 'P0001';
  END IF;
  NEW.period_id := period_row.id;

  SELECT s.books_start_date INTO books_start FROM accounting_settings s WHERE s.company_id = NEW.company_id;
  IF books_start IS NOT NULL AND NEW.posting_date < books_start AND NEW.voucher_type <> 'OPENING' THEN
    RAISE EXCEPTION 'ACCOUNTING_BEFORE_BOOKS_START: % is before the books start on %', NEW.posting_date, books_start
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gl_vouchers_before_insert ON "gl_vouchers";
CREATE TRIGGER gl_vouchers_before_insert BEFORE INSERT ON "gl_vouchers"
  FOR EACH ROW EXECUTE FUNCTION gl_voucher_before_insert();

-- A line belongs to a voucher created in this same transaction (so lines can
-- never be added to a committed voucher), to the voucher's company, carries the
-- voucher's date, and posts to an active, unfrozen, non-group account of that company.
CREATE OR REPLACE FUNCTION gl_entry_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  voucher_row record;
  account_row record;
BEGIN
  SELECT v.company_id, v.posting_date, v.created_txid INTO voucher_row
  FROM gl_vouchers v WHERE v.id = NEW.voucher_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_MISSING: voucher % does not exist', NEW.voucher_id USING ERRCODE = 'P0001';
  END IF;
  IF voucher_row.created_txid <> txid_current() THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_CLOSED: lines can only be added in the transaction that created the voucher'
      USING ERRCODE = 'P0001';
  END IF;
  IF voucher_row.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'ACCOUNTING_COMPANY_MISMATCH: line and voucher belong to different companies' USING ERRCODE = 'P0001';
  END IF;
  NEW.posting_date := voucher_row.posting_date;

  SELECT a.company_id, a.is_group, a.is_active, a.is_frozen, a.code, a.name INTO account_row
  FROM gl_accounts a WHERE a.id = NEW.account_id;
  IF NOT FOUND OR account_row.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'ACCOUNTING_ACCOUNT_NOT_POSTABLE: account % is not in this company', NEW.account_id USING ERRCODE = 'P0001';
  END IF;
  IF account_row.is_group THEN
    RAISE EXCEPTION 'ACCOUNTING_ACCOUNT_NOT_POSTABLE: % % is a group; post to an account under it', account_row.code, account_row.name
      USING ERRCODE = 'P0001';
  END IF;
  IF NOT account_row.is_active OR account_row.is_frozen THEN
    RAISE EXCEPTION 'ACCOUNTING_ACCOUNT_NOT_POSTABLE: % % is % and takes no postings', account_row.code, account_row.name,
      CASE WHEN account_row.is_frozen THEN 'frozen' ELSE 'inactive' END
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gl_entries_before_insert ON "gl_entries";
CREATE TRIGGER gl_entries_before_insert BEFORE INSERT ON "gl_entries"
  FOR EACH ROW EXECUTE FUNCTION gl_entry_before_insert();

-- At commit, every voucher created in the transaction has at least two lines
-- and its debits equal its credits.
CREATE OR REPLACE FUNCTION gl_voucher_assert_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  line_count integer;
  total_debit numeric;
  total_credit numeric;
BEGIN
  SELECT count(*), coalesce(sum(e.debit), 0), coalesce(sum(e.credit), 0)
    INTO line_count, total_debit, total_credit
  FROM gl_entries e WHERE e.voucher_id = NEW.id;
  IF line_count < 2 OR total_debit <> total_credit OR total_debit = 0 THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_UNBALANCED: voucher % has % lines, debits % and credits %', NEW.id, line_count, total_debit, total_credit
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS gl_vouchers_balanced ON "gl_vouchers";
CREATE CONSTRAINT TRIGGER gl_vouchers_balanced AFTER INSERT ON "gl_vouchers"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gl_voucher_assert_balanced();
