-- E-invoicing through a GST portal provider (accounting roadmap slice 4.5a).
--
-- A GST registration gets its place of business's city and PIN code (the seller's on an e-invoice), the provider
-- (GSP) it files through, the provider user name, when the credentials last verified (the password lives in the
-- company's secret vault), and whether its B2B invoices and notes get an IRN. Each document's e-invoice (IRN,
-- acknowledgement, signed invoice and QR code) is kept in einvoice_documents rather than on the document, with whether
-- the invoice's automatic email waits for the IRN, and every call to the provider in gsp_requests.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EinvoiceDocumentType') THEN
    CREATE TYPE "EinvoiceDocumentType" AS ENUM ('INVOICE', 'DEBIT_NOTE', 'CREDIT_NOTE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'EinvoiceStatus') THEN
    CREATE TYPE "EinvoiceStatus" AS ENUM ('PENDING', 'GENERATED', 'FAILED', 'CANCELLED');
  END IF;
END $$;

ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "location" TEXT;
ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "pincode" TEXT;
ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "gsp_provider" TEXT;
ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "gsp_username" TEXT;
ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "gsp_verified_at" TIMESTAMPTZ(6);
ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "einvoice_enabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "einvoice_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "registration_id" UUID NOT NULL,
    "document_type" "EinvoiceDocumentType" NOT NULL,
    "document_id" UUID NOT NULL,
    "document_number" TEXT NOT NULL,
    "status" "EinvoiceStatus" NOT NULL,
    "provider" TEXT,
    "irn" TEXT,
    "ack_number" TEXT,
    "ack_date" TIMESTAMPTZ(6),
    "signed_invoice" TEXT,
    "signed_qr_code" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "email_pending" BOOLEAN NOT NULL DEFAULT false,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generated_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "cancel_remark" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "einvoice_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "einvoice_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "einvoice_documents_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "gst_registrations"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "einvoice_documents_company_id_status_idx" ON "einvoice_documents"("company_id", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "einvoice_documents_document_type_document_id_key" ON "einvoice_documents"("document_type", "document_id");

CREATE TABLE IF NOT EXISTS "gsp_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "registration_id" UUID,
    "provider" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "document_type" "EinvoiceDocumentType",
    "document_id" UUID,
    "success" BOOLEAN NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT,
    "response" JSONB,
    "duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gsp_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gsp_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gsp_requests_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "gst_registrations"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "gsp_requests_company_id_created_at_idx" ON "gsp_requests"("company_id", "created_at");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['einvoice_documents', 'gsp_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
