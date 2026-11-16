-- CI runtime DB objects ------------------------------------------------------
-- `prisma db push` materializes the Prisma schema (tables, enums, indexes) but
-- NOT the hand-written PL/pgSQL triggers that live only in migration SQL. The
-- stock-ledger triggers are business-critical (running balance, stock summary
-- upsert, oversell guard), so the integration tests need them. This file holds
-- the CURRENT (latest) definitions and is applied right after `db push`.
--
-- All statements are idempotent (CREATE OR REPLACE / DROP TRIGGER IF EXISTS),
-- so it is safe to run repeatedly.

-- Oversell guard + per-(shop,product) serialization (latest: stock_balance_order)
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

DROP TRIGGER IF EXISTS trg_stock_negative_check ON stock_ledger;
CREATE TRIGGER trg_stock_negative_check
BEFORE INSERT ON stock_ledger
FOR EACH ROW
EXECUTE PROCEDURE trg_stock_ledger_before_insert();

-- Running balance, running stock value + stock_summary upsert (latest: stock_balance_order)
CREATE OR REPLACE FUNCTION trg_stock_ledger_after_insert()
RETURNS TRIGGER AS $$
DECLARE
  prev numeric(12,3);
  new_bal numeric(12,3);
  signed_value numeric(16,2);
BEGIN
  -- The stock on hand before this movement: the running total in the order
  -- movements were recorded, whatever their dates.
  SELECT current_stock INTO prev
  FROM stock_summary
  WHERE shop_id = NEW.shop_id AND product_id = NEW.product_id;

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

-- Posted document guards (function: 20261114220000_posted_document_guards; triggers below: 20261118100000_gst_cess_on_documents, 20261119100000_documents_tax_template)
CREATE OR REPLACE FUNCTION posted_document_guard() RETURNS trigger AS $$
DECLARE
  src text := TG_ARGV[0];
  frozen text[] := TG_ARGV[1]::text[];
  parent_col text := CASE WHEN TG_NARGS > 2 THEN TG_ARGV[2] ELSE 'id' END;
  doc_id uuid := (to_jsonb(OLD) ->> parent_col)::uuid;
  col text;
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM gl_vouchers v
    JOIN accounting_settings a ON a.company_id = v.company_id AND a.status = 'ACTIVE'
    WHERE v.source_type = src AND v.source_id = doc_id
  ) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ACCOUNTING_POSTED_DOCUMENT: This % has been posted to the ledger and cannot be deleted; void or reverse it instead', lower(replace(src, '_', ' '))
      USING ERRCODE = 'check_violation';
  END IF;
  FOREACH col IN ARRAY frozen LOOP
    IF (to_jsonb(OLD) -> col) IS DISTINCT FROM (to_jsonb(NEW) -> col) THEN
      RAISE EXCEPTION 'ACCOUNTING_POSTED_DOCUMENT: % of this % cannot change after it has been posted to the ledger', col, lower(replace(src, '_', ' '))
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- (latest: 20261205100000_foreign_currency_purchases)
DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,kind,against_invoice_id,place_of_supply,fx_rate_used}');

-- (latest: 20261115130000_debit_and_credit_notes)
DROP TRIGGER IF EXISTS credit_note_items_posted_guard ON credit_note_items;
CREATE TRIGGER credit_note_items_posted_guard BEFORE UPDATE OR DELETE ON credit_note_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{credit_note_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value}', 'credit_note_id');

-- (latest: 20261207100000_deferred_revenue)
DROP TRIGGER IF EXISTS invoice_items_posted_guard ON invoice_items;
CREATE TRIGGER invoice_items_posted_guard BEFORE UPDATE OR DELETE ON invoice_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{invoice_id,product_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value,service_start_date,service_end_date}', 'invoice_id');

-- (latest: 20261205100000_foreign_currency_purchases)
DROP TRIGGER IF EXISTS payment_receipts_posted_guard ON payment_receipts;
CREATE TRIGGER payment_receipts_posted_guard BEFORE UPDATE OR DELETE ON payment_receipts FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('PAYMENT_RECEIPT', '{invoice_id,shop_id,amount,receipt_date,method,currency,fx_rate_used}');

DROP TRIGGER IF EXISTS credit_notes_posted_guard ON credit_notes;
CREATE TRIGGER credit_notes_posted_guard BEFORE UPDATE OR DELETE ON credit_notes FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{customer_id,shop_id,credit_date,amount,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,tax_template_id}');

-- (latest: 20261205100000_foreign_currency_purchases)
DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount,reverse_charge,tds_section_id,tds_amount,tds_advance_base,currency,fx_rate_used}');

-- (latest: 20261208100000_deferred_expense)
DROP TRIGGER IF EXISTS supplier_bill_items_posted_guard ON supplier_bill_items;
CREATE TRIGGER supplier_bill_items_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{bill_header_id,account_id,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value,itc_eligible,service_start_date,service_end_date}', 'bill_header_id');

-- (latest: 20261205100000_foreign_currency_purchases)
DROP TRIGGER IF EXISTS supplier_payments_posted_guard ON supplier_payments;
CREATE TRIGGER supplier_payments_posted_guard BEFORE UPDATE OR DELETE ON supplier_payments FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_PAYMENT', '{supplier_bill_id,shop_id,amount,payment_date,method,currency,fx_rate_used}');

DROP TRIGGER IF EXISTS goods_receipt_header_posted_guard ON goods_receipt_header;
CREATE TRIGGER goods_receipt_header_posted_guard BEFORE UPDATE OR DELETE ON goods_receipt_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('GOODS_RECEIPT', '{shop_id,gr_date,total_value}');

-- Payment entries (latest: 20261125100000_tds_advances)
DROP TRIGGER IF EXISTS payment_entries_posted_guard ON payment_entries;
CREATE TRIGGER payment_entries_posted_guard BEFORE UPDATE OR DELETE ON payment_entries FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('PAYMENT_ENTRY', '{payment_type,party_type,party_id,shop_id,posting_date,account_id,amount,tds_section_id,tds_amount}');

CREATE OR REPLACE FUNCTION payment_entry_allocations_immutable() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'ACCOUNTING_LEDGER_IMMUTABLE: payment allocations cannot be changed or deleted; unreconcile instead'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS payment_entry_allocations_immutable ON payment_entry_allocations;
CREATE TRIGGER payment_entry_allocations_immutable BEFORE UPDATE OR DELETE ON payment_entry_allocations
  FOR EACH ROW EXECUTE FUNCTION payment_entry_allocations_immutable();

-- Share register entries are history (latest: 20261214100000_share_register).
CREATE OR REPLACE FUNCTION share_transfers_immutable() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'ACCOUNTING_LEDGER_IMMUTABLE: share register entries cannot be changed or deleted; reverse the entry instead'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS share_transfers_immutable ON share_transfers;
CREATE TRIGGER share_transfers_immutable BEFORE UPDATE OR DELETE ON share_transfers
  FOR EACH ROW EXECUTE FUNCTION share_transfers_immutable();
