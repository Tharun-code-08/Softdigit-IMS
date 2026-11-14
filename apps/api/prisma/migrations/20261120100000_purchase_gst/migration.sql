-- Accounting roadmap slice 4.2a: purchase GST.
--  * supplier_bill_header.reverse_charge: the bill is under reverse charge. The buyer pays its GST
--    to the government, so the supplier is owed the value before GST.
--  * supplier_bill_items.itc_eligible: the line's input tax can be claimed. When it cannot (blocked
--    credit), the tax is part of the line's cost.
--  * The posted-document guards freeze both, since the bill's voucher was built from them
--    (see 20261119100000_documents_tax_template).

ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "reverse_charge" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "itc_eligible" BOOLEAN NOT NULL DEFAULT true;

DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount,reverse_charge}');

DROP TRIGGER IF EXISTS supplier_bill_items_posted_guard ON supplier_bill_items;
CREATE TRIGGER supplier_bill_items_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_items FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{bill_header_id,account_id,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,line_value,itc_eligible}', 'bill_header_id');
