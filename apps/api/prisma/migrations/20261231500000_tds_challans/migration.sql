-- Accounting roadmap 2, slice 9.5: TDS challans and Form 26Q. TDS is deducted on supplier bills and advances (and
-- posted to TDS Payable); this records paying it to the government on a challan (ITNS 281: its BSR code, serial number
-- and date), which deductions each challan paid, the deductor's TAN for the quarterly return (Form 26Q), and the Form 16A
-- certificates issued to suppliers.

ALTER TABLE accounting_settings ADD COLUMN IF NOT EXISTS tan TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TdsChallanStatus') THEN
    CREATE TYPE "TdsChallanStatus" AS ENUM ('POSTED', 'VOID');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "tds_challans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "minor_head" TEXT NOT NULL DEFAULT '200',
    "assessment_year" TEXT NOT NULL,
    "bsr_code" TEXT NOT NULL,
    "challan_serial" TEXT NOT NULL,
    "deposit_date" DATE NOT NULL,
    "tds" DECIMAL(14,2) NOT NULL,
    "surcharge" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cess" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "interest" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "fee" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "other" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL,
    "bank_account_id" UUID,
    "payable_account_id" UUID,
    "expense_account_id" UUID,
    "status" "TdsChallanStatus" NOT NULL DEFAULT 'POSTED',
    "void_reason" TEXT,
    "voided_at" TIMESTAMPTZ(6),
    "remarks" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    CONSTRAINT "tds_challans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tds_challans_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tds_challans_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tds_challans_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "tds_sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tds_challans_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "tds_challans_payable_account_id_fkey" FOREIGN KEY ("payable_account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "tds_challans_expense_account_id_fkey" FOREIGN KEY ("expense_account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "tds_challans_company_id_deposit_date_idx" ON "tds_challans"("company_id", "deposit_date");
-- A challan's identification number (CIN) is its BSR code, date and serial number: one posted challan each. A voided
-- one can be recorded again.
CREATE UNIQUE INDEX IF NOT EXISTS "tds_challans_posted_cin_key" ON "tds_challans"("company_id", "bsr_code", "deposit_date", "challan_serial") WHERE "status" = 'POSTED';

-- Which deductions (a bill's or an advance's TDS) a challan paid: each deduction to one challan, whole.
CREATE TABLE IF NOT EXISTS "tds_challan_allocations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "challan_id" UUID NOT NULL,
    "supplier_bill_id" UUID,
    "payment_entry_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    CONSTRAINT "tds_challan_allocations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tds_challan_allocations_one_document" CHECK (("supplier_bill_id" IS NULL) <> ("payment_entry_id" IS NULL)),
    CONSTRAINT "tds_challan_allocations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tds_challan_allocations_challan_id_fkey" FOREIGN KEY ("challan_id") REFERENCES "tds_challans"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tds_challan_allocations_supplier_bill_id_fkey" FOREIGN KEY ("supplier_bill_id") REFERENCES "supplier_bill_header"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "tds_challan_allocations_payment_entry_id_fkey" FOREIGN KEY ("payment_entry_id") REFERENCES "payment_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "tds_challan_allocations_supplier_bill_id_key" ON "tds_challan_allocations"("supplier_bill_id");
CREATE UNIQUE INDEX IF NOT EXISTS "tds_challan_allocations_payment_entry_id_key" ON "tds_challan_allocations"("payment_entry_id");
CREATE INDEX IF NOT EXISTS "tds_challan_allocations_challan_id_idx" ON "tds_challan_allocations"("challan_id");

-- Form 16A, the quarterly TDS certificate (downloaded from TRACES), as issued to each supplier.
CREATE TABLE IF NOT EXISTS "tds_form16a" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "fiscal_year" TEXT NOT NULL,
    "quarter" SMALLINT NOT NULL,
    "certificate_number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "sent_on" DATE,
    "remarks" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    CONSTRAINT "tds_form16a_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tds_form16a_quarter_check" CHECK ("quarter" BETWEEN 1 AND 4),
    CONSTRAINT "tds_form16a_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tds_form16a_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "tds_form16a_company_id_supplier_id_fiscal_year_quarter_key" ON "tds_form16a"("company_id", "supplier_id", "fiscal_year", "quarter");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tds_challans', 'tds_challan_allocations', 'tds_form16a'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- A posted challan is voided, never changed: what its voucher was built from stays as it was. Which deductions it paid
-- can change (they do not touch the ledger).
DROP TRIGGER IF EXISTS tds_challans_posted_guard ON tds_challans;
CREATE TRIGGER tds_challans_posted_guard BEFORE UPDATE OR DELETE ON tds_challans FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('TDS_CHALLAN', '{shop_id,section_id,bsr_code,challan_serial,deposit_date,tds,surcharge,cess,interest,fee,other,total,bank_account_id,payable_account_id,expense_account_id}');

-- The India chart's account for interest and late fees on taxes (interest on TDS paid late, the late filing fee), for
-- charts seeded before this slice: 5224 under Indirect Expenses, where the template's group is there and neither the key
-- nor the code is taken. Row-level security is forced, so this runs unscoped for the session and resets it.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO gl_accounts (id, company_id, code, name, parent_id, root_type, account_type, is_group, template_key, created_at, updated_at)
SELECT gen_random_uuid(), parent.company_id, '5224', 'Interest and Fees on Taxes', parent.id, 'EXPENSE', 'EXPENSE_ACCOUNT', false, 'tax_interest_fees', now(), now()
FROM gl_accounts parent
WHERE parent.code = '5200' AND parent.is_group AND parent.root_type = 'EXPENSE'
  AND NOT EXISTS (SELECT 1 FROM gl_accounts a WHERE a.company_id = parent.company_id AND (a.template_key = 'tax_interest_fees' OR a.code = '5224'));

SELECT set_config('app.allow_unscoped_access', '', false);
