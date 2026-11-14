-- Accounting roadmap slice 3.4c: late fees (dunning fees) and payment orders.
--  * accounting_settings: how a late fee is worked out (a fixed charge plus yearly
--    interest on what is open), the grace days after the due date, and its GST rate.
--  * late_fee_charges: each late fee charged, as a debit note on the overdue
--    invoice; charge_key (invoice + the charge before it) makes two charges racing
--    for the same invoice collide, so an invoice is charged at most once per window.
--  * payment_orders (+lines): supplier bills picked to pay in one go; submitting
--    makes one payment entry per supplier, allocated to that supplier's bills.

ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "late_fee_fixed" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "late_fee_annual_percent" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "late_fee_grace_days" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "late_fee_gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 18;

CREATE TABLE IF NOT EXISTS "late_fee_charges" (
  "id"            UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"    UUID           NOT NULL,
  "invoice_id"    UUID           NOT NULL,
  "debit_note_id" UUID           NOT NULL,
  "charge_key"    TEXT           NOT NULL,
  "days_overdue"  INTEGER        NOT NULL,
  "open_amount"   DECIMAL(14,2)  NOT NULL,
  "interest_from" DATE           NOT NULL,
  "charged_on"    DATE           NOT NULL,
  "fee_amount"    DECIMAL(14,2)  NOT NULL,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by"    UUID,
  CONSTRAINT "late_fee_charges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "late_fee_charges_fee_positive" CHECK ("fee_amount" > 0),
  CONSTRAINT "late_fee_charges_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "late_fee_charges_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice_header"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "late_fee_charges_debit_note_id_fkey" FOREIGN KEY ("debit_note_id") REFERENCES "invoice_header"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "late_fee_charges_charge_key_key" ON "late_fee_charges"("charge_key");
CREATE UNIQUE INDEX IF NOT EXISTS "late_fee_charges_debit_note_id_key" ON "late_fee_charges"("debit_note_id");
CREATE INDEX IF NOT EXISTS "late_fee_charges_invoice_id_charged_on_idx" ON "late_fee_charges"("invoice_id", "charged_on");
CREATE INDEX IF NOT EXISTS "late_fee_charges_company_id_created_at_idx" ON "late_fee_charges"("company_id", "created_at");

CREATE TABLE IF NOT EXISTS "payment_orders" (
  "id"           UUID           NOT NULL DEFAULT gen_random_uuid(),
  "company_id"   UUID           NOT NULL,
  "shop_id"      UUID           NOT NULL,
  "order_number" TEXT           NOT NULL,
  "posting_date" DATE           NOT NULL,
  "method"       TEXT           NOT NULL,
  "account_id"   UUID,
  "remarks"      TEXT,
  "status"       TEXT           NOT NULL DEFAULT 'DRAFT',
  "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by"   UUID,
  "submitted_at" TIMESTAMPTZ(6),
  "submitted_by" UUID,
  "cancelled_at" TIMESTAMPTZ(6),
  CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_orders_company_id_order_number_key" ON "payment_orders"("company_id", "order_number");
CREATE INDEX IF NOT EXISTS "payment_orders_company_id_created_at_idx" ON "payment_orders"("company_id", "created_at");

CREATE TABLE IF NOT EXISTS "payment_order_lines" (
  "id"               UUID          NOT NULL DEFAULT gen_random_uuid(),
  "company_id"       UUID          NOT NULL,
  "order_id"         UUID          NOT NULL,
  "supplier_bill_id" UUID          NOT NULL,
  "supplier_id"      UUID          NOT NULL,
  "amount"           DECIMAL(14,2) NOT NULL,
  "payment_entry_id" UUID,
  CONSTRAINT "payment_order_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_order_lines_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "payment_order_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "payment_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_order_lines_supplier_bill_id_fkey" FOREIGN KEY ("supplier_bill_id") REFERENCES "supplier_bill_header"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_order_lines_payment_entry_id_fkey" FOREIGN KEY ("payment_entry_id") REFERENCES "payment_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_order_lines_order_id_supplier_bill_id_key" ON "payment_order_lines"("order_id", "supplier_bill_id");
CREATE INDEX IF NOT EXISTS "payment_order_lines_supplier_bill_id_idx" ON "payment_order_lines"("supplier_bill_id");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['late_fee_charges', 'payment_orders', 'payment_order_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
