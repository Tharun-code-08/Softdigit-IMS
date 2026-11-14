-- Accounting roadmap slice 4.1b: documents take any notified GST rate and carry cess.
--  * Lines keep the cess rate (% of the taxable value), the cess per unit and the
--    cess worked out; headers keep the total cess. A document's tax amount is GST
--    plus cess, so total = taxable + tax still holds.
--  * The posted-document guards (20261114220000_posted_document_guards) also freeze
--    the cess a posted document's voucher was built from.

ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "cess_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "cess_per_unit" DECIMAL(14,4) NOT NULL DEFAULT 0;
ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "total_cess" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "cess_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "cess_per_unit" DECIMAL(14,4) NOT NULL DEFAULT 0;
ALTER TABLE "sales_order_items" ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "sales_order_header" ADD COLUMN IF NOT EXISTS "total_cess" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "cess_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "cess_per_unit" DECIMAL(14,4) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "total_cess" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "credit_note_items" ADD COLUMN IF NOT EXISTS "cess_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "credit_note_items" ADD COLUMN IF NOT EXISTS "cess_per_unit" DECIMAL(14,4) NOT NULL DEFAULT 0;
ALTER TABLE "credit_note_items" ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "customer_return_items" ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- The guards, with the cess columns added to what a posted document keeps.
DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst,total_cess,kind,against_invoice_id}');

DROP TRIGGER IF EXISTS invoice_items_posted_guard ON invoice_items;
CREATE TRIGGER invoice_items_posted_guard BEFORE UPDATE OR DELETE ON invoice_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{invoice_id,product_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value}', 'invoice_id');

DROP TRIGGER IF EXISTS credit_notes_posted_guard ON credit_notes;
CREATE TRIGGER credit_notes_posted_guard BEFORE UPDATE OR DELETE ON credit_notes FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{customer_id,shop_id,credit_date,amount,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount}');

DROP TRIGGER IF EXISTS credit_note_items_posted_guard ON credit_note_items;
CREATE TRIGGER credit_note_items_posted_guard BEFORE UPDATE OR DELETE ON credit_note_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{credit_note_id,quantity,unit_price,discount_amount,gst_rate,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value}', 'credit_note_id');

DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,variance_amount}');

DROP TRIGGER IF EXISTS supplier_bill_items_posted_guard ON supplier_bill_items;
CREATE TRIGGER supplier_bill_items_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{bill_header_id,account_id,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value}', 'bill_header_id');
