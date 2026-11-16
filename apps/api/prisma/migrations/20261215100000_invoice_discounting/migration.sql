-- Invoice discounting (accounting roadmap slice 7.4): sales invoices pledged to a bank or financier for an advance
-- (bill discounting with recourse). The invoices stay in Debtors, since the customer still owes them; the advance is a
-- loan, posted when it is disbursed and repaid when it is settled.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'InvoiceDiscountingStatus') THEN
    CREATE TYPE "InvoiceDiscountingStatus" AS ENUM ('DRAFT', 'DISBURSED', 'SETTLED', 'CANCELLED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "invoice_discountings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "discounting_number" TEXT NOT NULL,
    "shop_id" UUID NOT NULL,
    "financier" TEXT NOT NULL,
    "reference" TEXT,
    "status" "InvoiceDiscountingStatus" NOT NULL DEFAULT 'DRAFT',
    "discount_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "invoice_total" DECIMAL(14,2) NOT NULL,
    "loan_amount" DECIMAL(14,2) NOT NULL,
    "charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bank_account_id" UUID NOT NULL,
    "loan_account_id" UUID NOT NULL,
    "charges_account_id" UUID,
    "disbursement_voucher_id" UUID,
    "disbursed_at" TIMESTAMPTZ(6),
    "settled_date" DATE,
    "settlement_account_id" UUID,
    "interest" DECIMAL(14,2),
    "interest_account_id" UUID,
    "settlement_voucher_id" UUID,
    "remarks" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "invoice_discountings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_discountings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "invoice_discountings_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "invoice_discountings_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "invoice_discountings_loan_account_id_fkey" FOREIGN KEY ("loan_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "invoice_discountings_charges_account_id_fkey" FOREIGN KEY ("charges_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "invoice_discountings_settlement_account_id_fkey" FOREIGN KEY ("settlement_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "invoice_discountings_interest_account_id_fkey" FOREIGN KEY ("interest_account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "invoice_discountings_company_id_discounting_number_key" ON "invoice_discountings"("company_id", "discounting_number");
CREATE INDEX IF NOT EXISTS "invoice_discountings_company_id_status_idx" ON "invoice_discountings"("company_id", "status");

CREATE TABLE IF NOT EXISTS "invoice_discounting_invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "discounting_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "outstanding" DECIMAL(14,2) NOT NULL,
    "live_invoice_id" UUID,
    CONSTRAINT "invoice_discounting_invoices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_discounting_invoices_discounting_id_fkey" FOREIGN KEY ("discounting_id") REFERENCES "invoice_discountings"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "invoice_discounting_invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "invoice_discounting_invoices_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice_header"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "invoice_discounting_invoices_discounting_id_invoice_id_key" ON "invoice_discounting_invoices"("discounting_id", "invoice_id");
-- An invoice is pledged to one live discounting at a time: the key is the invoice while its discounting is a draft or
-- disbursed, and cleared when it is settled or cancelled.
CREATE UNIQUE INDEX IF NOT EXISTS "invoice_discounting_invoices_live_invoice_id_key" ON "invoice_discounting_invoices"("live_invoice_id");
CREATE INDEX IF NOT EXISTS "invoice_discounting_invoices_invoice_id_idx" ON "invoice_discounting_invoices"("invoice_id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice_discountings', 'invoice_discounting_invoices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
