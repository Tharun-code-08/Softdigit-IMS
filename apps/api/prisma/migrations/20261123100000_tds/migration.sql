-- Accounting roadmap slice 4.3a: TDS (tax deducted at source) on supplier bills.
--  * tds_sections: the sections TDS is deducted under (194C contractors, 194J fees, …), with the rates for
--    individuals/HUFs, for others and without a PAN, the single-bill and yearly thresholds, whether only the
--    amount above the yearly threshold is taxed (194Q), and the TDS Payable account it posts to.
--  * lower_deduction_certificates: a supplier's section 197 certificate, a lower rate up to an amount, for a period.
--  * suppliers.tds_section_id: the section their bills deduct under by default. (A supplier's PAN is the one the
--    supplier form keeps in vat_number, else the one inside its GSTIN.)
--  * supplier_bill_header: the section, the certificate, the base (value before GST), the rate and the TDS
--    deducted. The supplier is owed the bill less its TDS, which is paid to the government for them.
--  * The bill's posted-document guard freezes the TDS (see 20261120100000_purchase_gst).

CREATE TABLE IF NOT EXISTS "tds_sections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "rate_individual" DECIMAL(7,4) NOT NULL,
  "rate_other" DECIMAL(7,4) NOT NULL,
  "rate_no_pan" DECIMAL(7,4) NOT NULL,
  "single_threshold" DECIMAL(14,2),
  "annual_threshold" DECIMAL(14,2),
  "on_excess_only" BOOLEAN NOT NULL DEFAULT false,
  "account_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" UUID,
  "updated_by" UUID,
  CONSTRAINT "tds_sections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tds_sections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tds_sections_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "tds_sections_company_id_code_key" ON "tds_sections"("company_id", "code");

CREATE TABLE IF NOT EXISTS "lower_deduction_certificates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "supplier_id" UUID NOT NULL,
  "section_id" UUID NOT NULL,
  "certificate_number" TEXT NOT NULL,
  "rate" DECIMAL(7,4) NOT NULL,
  "limit_amount" DECIMAL(14,2) NOT NULL,
  "valid_from" DATE NOT NULL,
  "valid_to" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" UUID,
  CONSTRAINT "lower_deduction_certificates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "lower_deduction_certificates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "lower_deduction_certificates_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "lower_deduction_certificates_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "tds_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "lower_deduction_certificates_company_id_certificate_number_key" ON "lower_deduction_certificates"("company_id", "certificate_number");
CREATE INDEX IF NOT EXISTS "lower_deduction_certificates_supplier_id_section_id_idx" ON "lower_deduction_certificates"("supplier_id", "section_id");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tds_sections', 'lower_deduction_certificates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

ALTER TABLE "suppliers" ADD COLUMN IF NOT EXISTS "tds_section_id" UUID;

ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tds_section_id" UUID;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tds_certificate_id" UUID;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tds_base" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tds_rate" DECIMAL(7,4) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "tds_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_tds_section_id_fkey') THEN
    ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tds_section_id_fkey"
      FOREIGN KEY ("tds_section_id") REFERENCES "tds_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_bill_header_tds_section_id_fkey') THEN
    ALTER TABLE "supplier_bill_header" ADD CONSTRAINT "supplier_bill_header_tds_section_id_fkey"
      FOREIGN KEY ("tds_section_id") REFERENCES "tds_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_bill_header_tds_certificate_id_fkey') THEN
    ALTER TABLE "supplier_bill_header" ADD CONSTRAINT "supplier_bill_header_tds_certificate_id_fkey"
      FOREIGN KEY ("tds_certificate_id") REFERENCES "lower_deduction_certificates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "supplier_bill_header_supplier_id_tds_section_id_bill_date_idx" ON "supplier_bill_header"("supplier_id", "tds_section_id", "bill_date");

DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount,reverse_charge,tds_section_id,tds_amount}');
