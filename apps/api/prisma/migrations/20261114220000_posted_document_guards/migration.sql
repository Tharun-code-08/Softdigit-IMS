-- Accounting roadmap slice 2.6: once a business document has been posted to the
-- ledger (a gl_vouchers row for it exists) and its company's books are active,
-- the fields the voucher was built from cannot change and the document cannot be
-- deleted. Status, payment and credit tallies, voids, reversals and print
-- branding stay updatable. Foreign-key cascades (deleting a company) are allowed,
-- as for the ledger itself. A company without active books is never affected.
--
-- Trigger arguments: the voucher source_type; the frozen columns as a text array
-- literal; optionally the column holding the parent document's id (for lines).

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

DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst}');

DROP TRIGGER IF EXISTS invoice_items_posted_guard ON invoice_items;
CREATE TRIGGER invoice_items_posted_guard BEFORE UPDATE OR DELETE ON invoice_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{invoice_id,product_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,line_value}', 'invoice_id');

DROP TRIGGER IF EXISTS payment_receipts_posted_guard ON payment_receipts;
CREATE TRIGGER payment_receipts_posted_guard BEFORE UPDATE OR DELETE ON payment_receipts FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('PAYMENT_RECEIPT', '{invoice_id,shop_id,amount,receipt_date,method,currency}');

DROP TRIGGER IF EXISTS credit_notes_posted_guard ON credit_notes;
CREATE TRIGGER credit_notes_posted_guard BEFORE UPDATE OR DELETE ON credit_notes FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{customer_id,shop_id,credit_date,amount,taxable_value,cgst_amount,sgst_amount,igst_amount}');

DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value}');

DROP TRIGGER IF EXISTS supplier_payments_posted_guard ON supplier_payments;
CREATE TRIGGER supplier_payments_posted_guard BEFORE UPDATE OR DELETE ON supplier_payments FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_PAYMENT', '{supplier_bill_id,shop_id,amount,payment_date,method}');

DROP TRIGGER IF EXISTS goods_receipt_header_posted_guard ON goods_receipt_header;
CREATE TRIGGER goods_receipt_header_posted_guard BEFORE UPDATE OR DELETE ON goods_receipt_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('GOODS_RECEIPT', '{shop_id,gr_date,total_value}');
