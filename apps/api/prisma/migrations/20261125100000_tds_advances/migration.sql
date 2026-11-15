-- TDS on advance payments (accounting roadmap slice 4.3b).
--
-- An advance paid to a supplier under a TDS section deducts TDS when it is paid (TDS is due on payment or credit,
-- whichever comes first). The entry keeps the section, the certificate whose lower rate applied, the base taxed, the
-- rate and the TDS: the supplier is credited with the whole amount, the bank pays out the amount less the TDS, and
-- TDS Payable takes the TDS. A later bill does not tax again the part of its value already taxed on advances, and
-- records that part in tds_advance_base.

ALTER TABLE "payment_entries" ADD COLUMN IF NOT EXISTS "tds_section_id" UUID;
ALTER TABLE "payment_entries" ADD COLUMN IF NOT EXISTS "tds_certificate_id" UUID;
ALTER TABLE "payment_entries" ADD COLUMN IF NOT EXISTS "tds_base" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "payment_entries" ADD COLUMN IF NOT EXISTS "tds_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "payment_entries" ADD COLUMN IF NOT EXISTS "tds_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tds_advance_base" DECIMAL(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_entries_tds_section_id_fkey') THEN
    ALTER TABLE "payment_entries" ADD CONSTRAINT "payment_entries_tds_section_id_fkey"
      FOREIGN KEY ("tds_section_id") REFERENCES "tds_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_entries_tds_certificate_id_fkey') THEN
    ALTER TABLE "payment_entries" ADD CONSTRAINT "payment_entries_tds_certificate_id_fkey"
      FOREIGN KEY ("tds_certificate_id") REFERENCES "lower_deduction_certificates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "payment_entries_party_id_tds_section_id_posting_date_idx" ON "payment_entries"("party_id", "tds_section_id", "posting_date");

-- A posted entry keeps its TDS, and a posted bill the part of its base taxed on advances
-- (see 20261114220000_posted_document_guards).
DROP TRIGGER IF EXISTS payment_entries_posted_guard ON payment_entries;
CREATE TRIGGER payment_entries_posted_guard BEFORE UPDATE OR DELETE ON payment_entries FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('PAYMENT_ENTRY', '{payment_type,party_type,party_id,shop_id,posting_date,account_id,amount,tds_section_id,tds_amount}');

DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount,reverse_charge,tds_section_id,tds_amount,tds_advance_base}');
