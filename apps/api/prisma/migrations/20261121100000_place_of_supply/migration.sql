-- Accounting roadmap slice 4.2b: place of supply.
--  * invoice_header.place_of_supply and sales_order_header.place_of_supply: the GST state code a sale
--    was supplied to (the customer's GSTIN state, else the state in their address, else the shop's own),
--    which decides CGST + SGST or IGST. Documents from before this slice keep null.
--  * The invoice's posted-document guard freezes it (see 20261119100000_documents_tax_template).

ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "place_of_supply" VARCHAR(2);
ALTER TABLE "sales_order_header" ADD COLUMN IF NOT EXISTS "place_of_supply" VARCHAR(2);

DROP TRIGGER IF EXISTS invoice_header_posted_guard ON invoice_header;
CREATE TRIGGER invoice_header_posted_guard BEFORE UPDATE OR DELETE ON invoice_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('INVOICE', '{customer_id,shop_id,invoice_date,sales_order_id,currency,total_value,tax_amount,discount_amount,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,kind,against_invoice_id,place_of_supply}');
