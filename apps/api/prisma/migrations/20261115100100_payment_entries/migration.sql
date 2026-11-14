-- Accounting roadmap slice 3.1: payment entries. Money received from a customer
-- or paid to a supplier, posted to the ledger once (Cash/Bank against the party's
-- Debtors or Creditors line), then allocated to invoices or bills, now or later.
-- Whatever is not allocated is an advance. Each allocation writes the legacy
-- payment row (payment_receipts / supplier_payments, linked by payment_entry_id)
-- that invoices, bills and their screens already read; unreconciling marks that
-- row reversed and adds a negative allocation. Allocations are append-only.

CREATE TYPE "PaymentEntryType" AS ENUM ('RECEIVE', 'PAY');
CREATE TYPE "PaymentEntryStatus" AS ENUM ('PENDING_APPROVAL', 'SUBMITTED', 'REJECTED', 'CANCELLED');
CREATE TYPE "PaymentAllocationDocType" AS ENUM ('INVOICE', 'SUPPLIER_BILL');

CREATE TABLE IF NOT EXISTS "payment_entries" (
  "id"                    UUID                 NOT NULL,
  "company_id"            UUID                 NOT NULL,
  "shop_id"               UUID                 NOT NULL,
  "entry_number"          TEXT                 NOT NULL,
  "payment_type"          "PaymentEntryType"   NOT NULL,
  "party_type"            "GlPartyType"        NOT NULL,
  "party_id"              UUID                 NOT NULL,
  "posting_date"          DATE                 NOT NULL,
  "method"                TEXT                 NOT NULL,
  "account_id"            UUID                 NOT NULL,
  "amount"                DECIMAL(14,2)        NOT NULL,
  "reference"             TEXT,
  "remarks"               TEXT,
  "status"                "PaymentEntryStatus" NOT NULL,
  "requested_allocations" JSONB,
  "approval_id"           UUID,
  "approver_id"           UUID,
  "rejection_reason"      TEXT,
  "voucher_id"            UUID,
  "cancel_reason"         TEXT,
  "cancelled_at"          TIMESTAMPTZ(6),
  "cancelled_by"          UUID,
  "created_at"            TIMESTAMPTZ(6)       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"            TIMESTAMPTZ(6)       NOT NULL,
  "created_by"            UUID,
  "updated_by"            UUID,
  CONSTRAINT "payment_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_entries_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "payment_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_entries_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "payment_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_entries_company_id_entry_number_key" ON "payment_entries"("company_id", "entry_number");
CREATE INDEX IF NOT EXISTS "payment_entries_company_id_party_type_party_id_idx" ON "payment_entries"("company_id", "party_type", "party_id");
CREATE INDEX IF NOT EXISTS "payment_entries_company_id_posting_date_idx" ON "payment_entries"("company_id", "posting_date");

CREATE TABLE IF NOT EXISTS "payment_entry_allocations" (
  "id"                     UUID                       NOT NULL,
  "company_id"             UUID                       NOT NULL,
  "payment_entry_id"       UUID                       NOT NULL,
  "document_type"          "PaymentAllocationDocType" NOT NULL,
  "document_id"            UUID                       NOT NULL,
  "amount"                 DECIMAL(14,2)              NOT NULL,
  "reverses_allocation_id" UUID,
  "payment_receipt_id"     UUID,
  "supplier_payment_id"    UUID,
  "reason"                 TEXT,
  "created_at"             TIMESTAMPTZ(6)             NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by"             UUID,
  CONSTRAINT "payment_entry_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_entry_allocations_amount_nonzero" CHECK ("amount" <> 0),
  CONSTRAINT "payment_entry_allocations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_entry_allocations_payment_entry_id_fkey" FOREIGN KEY ("payment_entry_id") REFERENCES "payment_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "payment_entry_allocations_reverses_allocation_id_fkey" FOREIGN KEY ("reverses_allocation_id") REFERENCES "payment_entry_allocations"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_entry_allocations_reverses_allocation_id_key" ON "payment_entry_allocations"("reverses_allocation_id");
CREATE INDEX IF NOT EXISTS "payment_entry_allocations_payment_entry_id_idx" ON "payment_entry_allocations"("payment_entry_id");
CREATE INDEX IF NOT EXISTS "payment_entry_allocations_company_id_document_type_document_idx" ON "payment_entry_allocations"("company_id", "document_type", "document_id");

-- The legacy payment rows an allocation writes point back at their entry; a
-- receipt written by an allocation is marked reversed when it is unreconciled.
ALTER TABLE "payment_receipts" ADD COLUMN IF NOT EXISTS "payment_entry_id" UUID;
ALTER TABLE "payment_receipts" ADD COLUMN IF NOT EXISTS "reversed_at" TIMESTAMPTZ(6);
ALTER TABLE "payment_receipts" ADD COLUMN IF NOT EXISTS "reversed_by" UUID;
ALTER TABLE "payment_receipts" ADD COLUMN IF NOT EXISTS "reversal_reason" TEXT;
CREATE INDEX IF NOT EXISTS "payment_receipts_payment_entry_id_idx" ON "payment_receipts"("payment_entry_id");
ALTER TABLE "supplier_payments" ADD COLUMN IF NOT EXISTS "payment_entry_id" UUID;
CREATE INDEX IF NOT EXISTS "supplier_payments_payment_entry_id_idx" ON "supplier_payments"("payment_entry_id");

-- Payment entries at or above this amount need someone else's approval; null means none do.
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "payment_approval_threshold" DECIMAL(16,2);

-- Allocations are a history: rows are added (a negative row undoes one), never changed or removed.
CREATE OR REPLACE FUNCTION payment_entry_allocations_immutable() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'ACCOUNTING_LEDGER_IMMUTABLE: payment allocations cannot be changed or deleted; unreconcile instead'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS payment_entry_allocations_immutable ON payment_entry_allocations;
CREATE TRIGGER payment_entry_allocations_immutable BEFORE UPDATE OR DELETE ON payment_entry_allocations
  FOR EACH ROW EXECUTE FUNCTION payment_entry_allocations_immutable();

-- A posted payment entry keeps what its voucher was built from (see 20261114220000_posted_document_guards).
DROP TRIGGER IF EXISTS payment_entries_posted_guard ON payment_entries;
CREATE TRIGGER payment_entries_posted_guard BEFORE UPDATE OR DELETE ON payment_entries FOR EACH ROW
  EXECUTE FUNCTION posted_document_guard('PAYMENT_ENTRY', '{payment_type,party_type,party_id,shop_id,posting_date,account_id,amount}');

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_entries', 'payment_entry_allocations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
