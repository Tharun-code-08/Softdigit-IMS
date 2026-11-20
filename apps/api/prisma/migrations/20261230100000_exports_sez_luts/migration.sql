-- Exports and SEZ supplies (accounting roadmap 2, slice 9.3): how an invoice is treated under GST beyond its place of
-- supply, the export details GSTR-1 table 6A asks for, and the letters of undertaking zero-rated supplies are made under
-- without paying IGST.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'GstInvoiceType') THEN
    CREATE TYPE "GstInvoiceType" AS ENUM ('REGULAR', 'EXPORT_WITH_TAX', 'EXPORT_UNDER_LUT', 'SEZ_WITH_TAX', 'SEZ_UNDER_LUT', 'DEEMED_EXPORT');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "gst_luts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "reference_number" TEXT NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    CONSTRAINT "gst_luts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gst_luts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- One LUT per GSTIN and financial year.
CREATE UNIQUE INDEX IF NOT EXISTS "gst_luts_company_id_gstin_financial_year_key" ON "gst_luts"("company_id", "gstin", "financial_year");

-- Existing invoices are regular sales.
ALTER TABLE "invoice_header"
  ADD COLUMN IF NOT EXISTS "invoice_type" "GstInvoiceType" NOT NULL DEFAULT 'REGULAR',
  ADD COLUMN IF NOT EXISTS "lut_id" UUID,
  ADD COLUMN IF NOT EXISTS "export_country" VARCHAR(2),
  ADD COLUMN IF NOT EXISTS "export_port_code" VARCHAR(6),
  ADD COLUMN IF NOT EXISTS "shipping_bill_number" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "shipping_bill_date" DATE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_header_lut_id_fkey') THEN
    -- A LUT an invoice was made under cannot be deleted.
    ALTER TABLE "invoice_header" ADD CONSTRAINT "invoice_header_lut_id_fkey" FOREIGN KEY ("lut_id") REFERENCES "gst_luts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
END $$;

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  ALTER TABLE gst_luts ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_gst_luts_company ON gst_luts;
  EXECUTE format('CREATE POLICY rls_gst_luts_company ON gst_luts USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE gst_luts FORCE ROW LEVEL SECURITY;
END $$;
