-- Cheque printing and the bank guarantee register (accounting roadmap slice 5.2c).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ChequeDateStyle') THEN
    CREATE TYPE "ChequeDateStyle" AS ENUM ('BOXES', 'TEXT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ChequePaper') THEN
    CREATE TYPE "ChequePaper" AS ENUM ('CHEQUE', 'A4');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankGuaranteeKind') THEN
    CREATE TYPE "BankGuaranteeKind" AS ENUM ('GIVEN', 'RECEIVED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BankGuaranteeStatus') THEN
    CREATE TYPE "BankGuaranteeStatus" AS ENUM ('ACTIVE', 'RELEASED', 'INVOKED', 'CANCELLED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "cheque_print_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID,
    "name" VARCHAR(100) NOT NULL,
    "paper" "ChequePaper" NOT NULL DEFAULT 'CHEQUE',
    "width_mm" DECIMAL(6,1) NOT NULL DEFAULT 202,
    "height_mm" DECIMAL(6,1) NOT NULL DEFAULT 92,
    "offset_x_mm" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "offset_y_mm" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "font_size_pt" INTEGER NOT NULL DEFAULT 11,
    "date_style" "ChequeDateStyle" NOT NULL DEFAULT 'BOXES',
    "ac_payee" BOOLEAN NOT NULL DEFAULT true,
    "print_account_number" BOOLEAN NOT NULL DEFAULT false,
    "signatory_text" VARCHAR(100),
    "layout" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "cheque_print_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cheque_print_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "cheque_print_templates_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "company_bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "cheque_print_templates_company_id_idx" ON "cheque_print_templates"("company_id");

CREATE TABLE IF NOT EXISTS "bank_guarantees" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "kind" "BankGuaranteeKind" NOT NULL,
    "guarantee_number" VARCHAR(50) NOT NULL,
    "bank_account_id" UUID,
    "bank_name" VARCHAR(100) NOT NULL,
    "branch" VARCHAR(100),
    "party_type" "GlPartyType",
    "party_id" UUID,
    "beneficiary" VARCHAR(150) NOT NULL,
    "purpose" VARCHAR(300),
    "amount" DECIMAL(16,2) NOT NULL,
    "issue_date" DATE NOT NULL,
    "expiry_date" DATE NOT NULL,
    "claim_expiry_date" DATE,
    "margin_money" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "charges" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "fixed_deposit_number" VARCHAR(50),
    "status" "BankGuaranteeStatus" NOT NULL DEFAULT 'ACTIVE',
    "closed_on" DATE,
    "notes" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "bank_guarantees_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_guarantees_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bank_guarantees_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "company_bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "bank_guarantees_company_id_kind_guarantee_number_key" ON "bank_guarantees"("company_id", "kind", "guarantee_number");
CREATE INDEX IF NOT EXISTS "bank_guarantees_company_id_status_expiry_date_idx" ON "bank_guarantees"("company_id", "status", "expiry_date");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cheque_print_templates', 'bank_guarantees'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
