-- Accounting roadmap slice 3.2: payment terms and modes of payment.
--  * payment_terms_templates (+items): how a document's total falls due, in
--    portions (e.g. 50% now, 50% thirty days after month end).
--  * payment_schedules: the due dates and amounts a template gave an invoice or
--    supplier bill when it was made.
--  * party_finance_profiles: a customer's or supplier's default terms.
--  * accounting_settings: the company-wide default terms for customers and suppliers.
--  * modes_of_payment: a payment method's name (as typed on receipts and payments)
--    and the cash or bank account it moves money through.

CREATE TYPE "PaymentTermsDueBasis" AS ENUM ('DAYS_AFTER_DOCUMENT', 'DAYS_AFTER_MONTH_END');
CREATE TYPE "ModeOfPaymentType" AS ENUM ('CASH', 'BANK', 'GENERAL');

CREATE TABLE IF NOT EXISTS "payment_terms_templates" (
  "id"         UUID           NOT NULL,
  "company_id" UUID           NOT NULL,
  "name"       TEXT           NOT NULL,
  "is_active"  BOOLEAN        NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "created_by" UUID,
  "updated_by" UUID,
  CONSTRAINT "payment_terms_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_terms_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_terms_templates_company_id_name_key" ON "payment_terms_templates"("company_id", "name");

CREATE TABLE IF NOT EXISTS "payment_terms_template_items" (
  "id"              UUID                   NOT NULL,
  "template_id"     UUID                   NOT NULL,
  "line_no"         INTEGER                NOT NULL,
  "description"     TEXT,
  "portion_percent" DECIMAL(7,4)           NOT NULL,
  "due_basis"       "PaymentTermsDueBasis" NOT NULL DEFAULT 'DAYS_AFTER_DOCUMENT',
  "credit_days"     INTEGER                NOT NULL DEFAULT 0,
  CONSTRAINT "payment_terms_template_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_terms_template_items_portion" CHECK ("portion_percent" > 0 AND "portion_percent" <= 100),
  CONSTRAINT "payment_terms_template_items_days" CHECK ("credit_days" >= 0),
  CONSTRAINT "payment_terms_template_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "payment_terms_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_terms_template_items_template_id_line_no_key" ON "payment_terms_template_items"("template_id", "line_no");

CREATE TABLE IF NOT EXISTS "payment_schedules" (
  "id"              UUID                       NOT NULL,
  "company_id"      UUID                       NOT NULL,
  "document_type"   "PaymentAllocationDocType" NOT NULL,
  "document_id"     UUID                       NOT NULL,
  "template_id"     UUID,
  "line_no"         INTEGER                    NOT NULL,
  "description"     TEXT,
  "due_date"        DATE                       NOT NULL,
  "portion_percent" DECIMAL(7,4)               NOT NULL,
  "amount"          DECIMAL(14,2)              NOT NULL,
  "created_at"      TIMESTAMPTZ(6)             NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_schedules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_schedules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_schedules_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "payment_terms_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_schedules_document_type_document_id_line_no_key" ON "payment_schedules"("document_type", "document_id", "line_no");
CREATE INDEX IF NOT EXISTS "payment_schedules_company_id_due_date_idx" ON "payment_schedules"("company_id", "due_date");

CREATE TABLE IF NOT EXISTS "party_finance_profiles" (
  "id"                        UUID           NOT NULL,
  "company_id"                UUID           NOT NULL,
  "party_type"                "GlPartyType"  NOT NULL,
  "party_id"                  UUID           NOT NULL,
  "payment_terms_template_id" UUID,
  "updated_at"                TIMESTAMPTZ(6) NOT NULL,
  "updated_by"                UUID,
  CONSTRAINT "party_finance_profiles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_finance_profiles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "party_finance_profiles_payment_terms_template_id_fkey" FOREIGN KEY ("payment_terms_template_id") REFERENCES "payment_terms_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "party_finance_profiles_company_id_party_type_party_id_key" ON "party_finance_profiles"("company_id", "party_type", "party_id");

CREATE TABLE IF NOT EXISTS "modes_of_payment" (
  "id"         UUID                NOT NULL,
  "company_id" UUID                NOT NULL,
  "name"       TEXT                NOT NULL,
  "type"       "ModeOfPaymentType" NOT NULL,
  "account_id" UUID,
  "is_active"  BOOLEAN             NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6)      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6)      NOT NULL,
  "created_by" UUID,
  "updated_by" UUID,
  CONSTRAINT "modes_of_payment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "modes_of_payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "modes_of_payment_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "modes_of_payment_company_id_name_key" ON "modes_of_payment"("company_id", "name");

ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "default_customer_terms_id" UUID;
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "default_supplier_terms_id" UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_settings_default_customer_terms_id_fkey') THEN
    ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_default_customer_terms_id_fkey"
      FOREIGN KEY ("default_customer_terms_id") REFERENCES "payment_terms_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_settings_default_supplier_terms_id_fkey') THEN
    ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_default_supplier_terms_id_fkey"
      FOREIGN KEY ("default_supplier_terms_id") REFERENCES "payment_terms_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Fail-closed tenant isolation: company tables by company_id; template lines through their template.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  child text := format('(%s OR EXISTS (SELECT 1 FROM payment_terms_templates t WHERE t.id = template_id AND t.company_id = %s))', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_terms_templates', 'payment_schedules', 'party_finance_profiles', 'modes_of_payment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  ALTER TABLE payment_terms_template_items ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_payment_terms_template_items_company ON payment_terms_template_items;
  EXECUTE format('CREATE POLICY rls_payment_terms_template_items_company ON payment_terms_template_items USING %1$s WITH CHECK %1$s', child);
  ALTER TABLE payment_terms_template_items FORCE ROW LEVEL SECURITY;
END $$;
