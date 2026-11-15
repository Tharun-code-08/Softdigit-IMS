-- Accounting roadmap 6.1c: foreign-currency supplier bills and supplier payments.
--
-- A bill or payment in another currency than the base keeps its currency and its rate to the base currency;
-- without a rate it is in the base currency (as every bill and payment before this migration). The currency
-- column has no default: the sales-side columns defaulted to USD until slice 0.4, which left older rupee
-- documents saying USD.

ALTER TABLE supplier_bill_header ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE supplier_bill_header ADD COLUMN IF NOT EXISTS fx_rate_used DECIMAL(18, 8);
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE supplier_payments ADD COLUMN IF NOT EXISTS fx_rate_used DECIMAL(18, 8);

-- Posted documents keep the rate their vouchers were converted at (the reports convert at it too).
DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount,reverse_charge,tds_section_id,tds_amount,tds_advance_base,currency,fx_rate_used}');

DROP TRIGGER IF EXISTS supplier_payments_posted_guard ON supplier_payments;
CREATE TRIGGER supplier_payments_posted_guard BEFORE UPDATE OR DELETE ON supplier_payments FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_PAYMENT', '{supplier_bill_id,shop_id,amount,payment_date,method,currency,fx_rate_used}');

-- The sales side's rates (6.1b) too.
DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,kind,against_invoice_id,place_of_supply,fx_rate_used}');

DROP TRIGGER IF EXISTS payment_receipts_posted_guard ON payment_receipts;
CREATE TRIGGER payment_receipts_posted_guard BEFORE UPDATE OR DELETE ON payment_receipts FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('PAYMENT_RECEIPT', '{invoice_id,shop_id,amount,receipt_date,method,currency,fx_rate_used}');
