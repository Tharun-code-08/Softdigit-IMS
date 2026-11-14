-- Journal entries (accounting roadmap slice 1.4): header and lines, and the
-- company's approval threshold. New tables and one nullable column; forced,
-- fail-closed row-level security.

-- CreateEnum
CREATE TYPE "JournalEntryType" AS ENUM ('JOURNAL', 'CONTRA', 'OPENING', 'BANK', 'CASH', 'CREDIT_NOTE', 'DEBIT_NOTE', 'DEPRECIATION', 'WRITE_OFF');

-- CreateEnum
CREATE TYPE "JournalEntryStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'POSTED', 'CANCELLED');

-- AlterEnum

-- AlterTable
ALTER TABLE "accounting_settings" ADD COLUMN     "journal_approval_threshold" DECIMAL(16,2);

-- CreateTable
CREATE TABLE "journal_entry_header" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "entry_number" TEXT NOT NULL,
    "entry_type" "JournalEntryType" NOT NULL DEFAULT 'JOURNAL',
    "posting_date" DATE NOT NULL,
    "reference" TEXT,
    "remarks" TEXT,
    "status" "JournalEntryStatus" NOT NULL DEFAULT 'DRAFT',
    "total_debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "voucher_id" UUID,
    "reversal_voucher_id" UUID,
    "approval_id" UUID,
    "approver_id" UUID,
    "rejection_reason" TEXT,
    "cancel_reason" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "posted_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "journal_entry_header_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entry_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "shop_id" UUID,
    "cost_center_id" UUID,
    "party_type" "GlPartyType",
    "party_id" UUID,
    "debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "remarks" TEXT,

    CONSTRAINT "journal_entry_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_header_voucher_id_key" ON "journal_entry_header"("voucher_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_header_reversal_voucher_id_key" ON "journal_entry_header"("reversal_voucher_id");

-- CreateIndex
CREATE INDEX "journal_entry_header_company_id_status_posting_date_idx" ON "journal_entry_header"("company_id", "status", "posting_date");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_header_company_id_entry_number_key" ON "journal_entry_header"("company_id", "entry_number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_items_entry_id_line_no_key" ON "journal_entry_items"("entry_id", "line_no");

-- AddForeignKey
ALTER TABLE "journal_entry_header" ADD CONSTRAINT "journal_entry_header_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_items" ADD CONSTRAINT "journal_entry_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_items" ADD CONSTRAINT "journal_entry_items_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entry_header"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_items" ADD CONSTRAINT "journal_entry_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;


ALTER TABLE "journal_entry_items" ADD CONSTRAINT "journal_entry_items_one_side_check"
  CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0));
ALTER TABLE "journal_entry_items" ADD CONSTRAINT "journal_entry_items_party_check"
  CHECK (("party_type" IS NULL) = ("party_id" IS NULL));
ALTER TABLE "accounting_settings" ADD CONSTRAINT "accounting_settings_journal_threshold_check"
  CHECK ("journal_approval_threshold" IS NULL OR "journal_approval_threshold" > 0);

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['journal_entry_header', 'journal_entry_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
