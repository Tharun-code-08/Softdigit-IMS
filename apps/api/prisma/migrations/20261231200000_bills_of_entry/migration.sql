-- Accounting roadmap 2, slice 9.4: imports.
--
-- A bill of entry records the customs duty, IGST and cess paid on imported goods: the IGST and cess are input tax
-- credit (GSTR-3B 4(A)(1)), the duty a cost. A supplier bill can be an import (from a supplier outside India): its goods
-- carry no GST, and under reverse charge it is an import of services (4(A)(2)).

SELECT set_config('app.allow_unscoped_access', 'true', false);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BillOfEntryStatus') THEN
    CREATE TYPE "BillOfEntryStatus" AS ENUM ('POSTED', 'VOID');
  END IF;
END $$;

-- Supplier bills: imports. Bills in a foreign currency were already treated as imports (IGST, no TDS).
ALTER TABLE supplier_bill_header ADD COLUMN IF NOT EXISTS is_import BOOLEAN NOT NULL DEFAULT false;
UPDATE supplier_bill_header SET is_import = true WHERE currency IS NOT NULL AND NOT is_import;

-- A posted bill keeps whether it is an import: GSTR-3B reports its tax by it.
DROP TRIGGER IF EXISTS supplier_bill_header_posted_guard ON supplier_bill_header;
CREATE TRIGGER supplier_bill_header_posted_guard BEFORE UPDATE OR DELETE ON supplier_bill_header FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('SUPPLIER_BILL', '{supplier_id,shop_id,bill_date,goods_receipt_id,total_value,taxable_value,total_cgst,total_sgst,total_igst,total_cess,tax_template_id,variance_amount,reverse_charge,tds_section_id,tds_amount,tds_advance_base,currency,fx_rate_used,is_import}');

CREATE TABLE IF NOT EXISTS "bills_of_entry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "port_code" TEXT NOT NULL,
    "supplier_id" UUID,
    "supplier_bill_id" UUID,
    "sez_gstin" TEXT,
    "assessable_value" DECIMAL(14,2) NOT NULL,
    "customs_duty" DECIMAL(14,2) NOT NULL,
    "igst" DECIMAL(14,2) NOT NULL,
    "cess" DECIMAL(14,2) NOT NULL,
    "total_amount" DECIMAL(14,2) NOT NULL,
    "duty_account_id" UUID,
    "payable_account_id" UUID,
    "status" "BillOfEntryStatus" NOT NULL DEFAULT 'POSTED',
    "void_reason" TEXT,
    "voided_at" TIMESTAMPTZ(6),
    "remarks" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,
    CONSTRAINT "bills_of_entry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bills_of_entry_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bills_of_entry_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "bills_of_entry_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "bills_of_entry_supplier_bill_id_fkey" FOREIGN KEY ("supplier_bill_id") REFERENCES "supplier_bill_header"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "bills_of_entry_duty_account_id_fkey" FOREIGN KEY ("duty_account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "bills_of_entry_payable_account_id_fkey" FOREIGN KEY ("payable_account_id") REFERENCES "gl_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "bills_of_entry_shop_id_date_idx" ON "bills_of_entry"("shop_id", "date");
CREATE INDEX IF NOT EXISTS "bills_of_entry_company_id_port_code_number_idx" ON "bills_of_entry"("company_id", "port_code", "number");
CREATE INDEX IF NOT EXISTS "bills_of_entry_supplier_bill_id_idx" ON "bills_of_entry"("supplier_bill_id");

CREATE TABLE IF NOT EXISTS "bill_of_entry_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "bill_of_entry_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "hsn_code" TEXT,
    "quantity" DECIMAL(14,3),
    "uom" TEXT,
    "assessable_value" DECIMAL(14,2) NOT NULL,
    "customs_duty" DECIMAL(14,2) NOT NULL,
    "gst_rate" DECIMAL(7,4) NOT NULL,
    "igst" DECIMAL(14,2) NOT NULL,
    "cess" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "itc_eligible" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "bill_of_entry_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bill_of_entry_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bill_of_entry_lines_bill_of_entry_id_fkey" FOREIGN KEY ("bill_of_entry_id") REFERENCES "bills_of_entry"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "bill_of_entry_lines_bill_of_entry_id_line_no_key" ON "bill_of_entry_lines"("bill_of_entry_id", "line_no");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bills_of_entry', 'bill_of_entry_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- A posted bill of entry is voided, never changed: what its voucher was built from stays as it was.
DROP TRIGGER IF EXISTS bills_of_entry_posted_guard ON bills_of_entry;
CREATE TRIGGER bills_of_entry_posted_guard BEFORE UPDATE OR DELETE ON bills_of_entry FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('BILL_OF_ENTRY', '{shop_id,gstin,number,date,port_code,supplier_bill_id,assessable_value,customs_duty,igst,cess,total_amount,duty_account_id,payable_account_id}');
DROP TRIGGER IF EXISTS bill_of_entry_lines_posted_guard ON bill_of_entry_lines;
CREATE TRIGGER bill_of_entry_lines_posted_guard BEFORE UPDATE OR DELETE ON bill_of_entry_lines FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('BILL_OF_ENTRY', '{bill_of_entry_id,assessable_value,customs_duty,gst_rate,igst,cess,itc_eligible}', 'bill_of_entry_id');

-- The India chart's customs accounts, for charts seeded before this slice: Customs Duty (5130) under Direct Expenses
-- and Customs Duty Payable (2160) under Current Liabilities. Only where the template's group is there and neither the
-- key nor the code is taken; a chart laid out otherwise picks its accounts on the bill of entry.
INSERT INTO gl_accounts (id, company_id, code, name, parent_id, root_type, account_type, is_group, template_key, created_at, updated_at)
SELECT gen_random_uuid(), parent.company_id, '5130', 'Customs Duty', parent.id, 'EXPENSE', 'CHARGEABLE', false, 'customs_duty', now(), now()
FROM gl_accounts parent
WHERE parent.code = '5100' AND parent.is_group AND parent.root_type = 'EXPENSE'
  AND NOT EXISTS (SELECT 1 FROM gl_accounts a WHERE a.company_id = parent.company_id AND (a.template_key = 'customs_duty' OR a.code = '5130'));

INSERT INTO gl_accounts (id, company_id, code, name, parent_id, root_type, account_type, is_group, template_key, created_at, updated_at)
SELECT gen_random_uuid(), parent.company_id, '2160', 'Customs Duty Payable', parent.id, 'LIABILITY', NULL, false, 'customs_duty_payable', now(), now()
FROM gl_accounts parent
WHERE parent.code = '2100' AND parent.is_group AND parent.root_type = 'LIABILITY'
  AND NOT EXISTS (SELECT 1 FROM gl_accounts a WHERE a.company_id = parent.company_id AND (a.template_key = 'customs_duty_payable' OR a.code = '2160'));

SELECT set_config('app.allow_unscoped_access', '', false);
