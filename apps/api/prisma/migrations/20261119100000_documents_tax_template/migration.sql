-- Accounting roadmap slice 4.1c: documents post their tax through the tax template the rules pick.
--  * invoice_header, credit_notes and supplier_bill_header keep the template that
--    decided which accounts their CGST/SGST/IGST/cess posted to.
--  * The posted-document guards also freeze it (see 20261118100000_gst_cess_on_documents).

ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "tax_template_id" UUID;
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "tax_template_id" UUID;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tax_template_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_header_tax_template_id_fkey') THEN
    ALTER TABLE "invoice_header" ADD CONSTRAINT "invoice_header_tax_template_id_fkey"
      FOREIGN KEY ("tax_template_id") REFERENCES "tax_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_tax_template_id_fkey') THEN
    ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_tax_template_id_fkey"
      FOREIGN KEY ("tax_template_id") REFERENCES "tax_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_bill_header_tax_template_id_fkey') THEN
    ALTER TABLE "supplier_bill_header" ADD CONSTRAINT "supplier_bill_header_tax_template_id_fkey"
      FOREIGN KEY ("tax_template_id") REFERENCES "tax_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,kind,against_invoice_id}');

DROP TRIGGER IF EXISTS credit_notes_posted_guard ON credit_notes;
CREATE TRIGGER credit_notes_posted_guard BEFORE UPDATE OR DELETE ON credit_notes FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('CREDIT_NOTE', '{customer_id,shop_id,credit_date,amount,taxable_value,cgst_amount,sgst_amount,igst_amount,cess_amount,tax_template_id}');

DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount}');
