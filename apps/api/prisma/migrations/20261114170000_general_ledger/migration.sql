-- The general ledger (accounting roadmap slice 1.3): vouchers and their lines.
-- New tables only. The ledger is append-only and self-checking: triggers refuse
-- edits and deletes, refuse postings outside open periods or to group, frozen
-- or inactive accounts, refuse lines added after their voucher's transaction,
-- and check at commit that every voucher balances. The same functions and
-- triggers are mirrored in prisma/ci-runtime-objects.sql for db-push databases.

-- CreateEnum
CREATE TYPE "GlVoucherType" AS ENUM ('JOURNAL', 'OPENING', 'SYSTEM', 'PERIOD_CLOSING');

-- CreateEnum
CREATE TYPE "GlPartyType" AS ENUM ('CUSTOMER', 'SUPPLIER');

-- CreateTable
CREATE TABLE "gl_vouchers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "voucher_type" "GlVoucherType" NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "source_event" TEXT NOT NULL,
    "reference" TEXT,
    "posting_date" DATE NOT NULL,
    "period_id" UUID,
    "description" TEXT,
    "reverses_voucher_id" UUID,
    "created_txid" BIGINT NOT NULL DEFAULT txid_current(),
    "seq" BIGSERIAL NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "gl_vouchers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_entries" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "shop_id" UUID,
    "cost_center_id" UUID,
    "party_type" "GlPartyType",
    "party_id" UUID,
    "debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "posting_date" DATE NOT NULL,
    "remarks" TEXT,
    "seq" BIGSERIAL NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gl_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gl_vouchers_reverses_voucher_id_key" ON "gl_vouchers"("reverses_voucher_id");

-- CreateIndex
CREATE UNIQUE INDEX "gl_vouchers_seq_key" ON "gl_vouchers"("seq");

-- CreateIndex
CREATE INDEX "gl_vouchers_company_id_posting_date_idx" ON "gl_vouchers"("company_id", "posting_date");

-- CreateIndex
CREATE UNIQUE INDEX "gl_vouchers_company_id_source_type_source_id_source_event_key" ON "gl_vouchers"("company_id", "source_type", "source_id", "source_event");

-- CreateIndex
CREATE UNIQUE INDEX "gl_entries_seq_key" ON "gl_entries"("seq");

-- CreateIndex
CREATE INDEX "gl_entries_company_id_account_id_posting_date_idx" ON "gl_entries"("company_id", "account_id", "posting_date");

-- CreateIndex
CREATE INDEX "gl_entries_company_id_party_type_party_id_posting_date_idx" ON "gl_entries"("company_id", "party_type", "party_id", "posting_date");

-- CreateIndex
CREATE INDEX "gl_entries_voucher_id_idx" ON "gl_entries"("voucher_id");

-- AddForeignKey
ALTER TABLE "gl_vouchers" ADD CONSTRAINT "gl_vouchers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_vouchers" ADD CONSTRAINT "gl_vouchers_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "accounting_periods"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_vouchers" ADD CONSTRAINT "gl_vouchers_reverses_voucher_id_fkey" FOREIGN KEY ("reverses_voucher_id") REFERENCES "gl_vouchers"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "gl_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "cost_centers"("id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Each line is a debit or a credit, positive, never both.
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_one_side_check"
  CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0));
-- A party is named with its type, or not at all.
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_party_check"
  CHECK (("party_type" IS NULL) = ("party_id" IS NULL));
ALTER TABLE "gl_vouchers" ADD CONSTRAINT "gl_vouchers_not_self_reversal_check"
  CHECK ("reverses_voucher_id" IS NULL OR "reverses_voucher_id" <> "id");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gl_vouchers', 'gl_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- General ledger guarantees (accounting roadmap slice 1.3). Every error message
-- starts with a stable ACCOUNTING_* code the API maps to a readable response.

-- Ledger rows are history: never edited, never removed one by one. Changes are
-- allowed only as the FK cascade from deleting the company (inside the RI
-- trigger, so pg_trigger_depth() > 1).
CREATE OR REPLACE FUNCTION gl_ledger_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'UPDATE') AND pg_trigger_depth() > 1 THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'ACCOUNTING_LEDGER_IMMUTABLE: % rows cannot be changed (% rejected); post a reversing voucher instead', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS gl_vouchers_immutable ON "gl_vouchers";
CREATE TRIGGER gl_vouchers_immutable BEFORE UPDATE OR DELETE ON "gl_vouchers"
  FOR EACH ROW EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_vouchers_no_truncate ON "gl_vouchers";
CREATE TRIGGER gl_vouchers_no_truncate BEFORE TRUNCATE ON "gl_vouchers"
  FOR EACH STATEMENT EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_entries_immutable ON "gl_entries";
CREATE TRIGGER gl_entries_immutable BEFORE UPDATE OR DELETE ON "gl_entries"
  FOR EACH ROW EXECUTE FUNCTION gl_ledger_immutable();
DROP TRIGGER IF EXISTS gl_entries_no_truncate ON "gl_entries";
CREATE TRIGGER gl_entries_no_truncate BEFORE TRUNCATE ON "gl_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION gl_ledger_immutable();

-- A voucher must be dated in an open period of its company, and (once the
-- books are active) on or after the books start, except opening balances.
-- Its period is recorded, and its creating transaction is stamped by the
-- database, never by the caller.
CREATE OR REPLACE FUNCTION gl_voucher_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  period_row record;
  books_start date;
BEGIN
  NEW.created_txid := txid_current();

  SELECT p.id, p.status, p.name INTO period_row
  FROM accounting_periods p
  WHERE p.company_id = NEW.company_id
    AND NEW.posting_date BETWEEN p.start_date AND p.end_date
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNTING_NO_PERIOD: no accounting period covers %; add the fiscal year first', NEW.posting_date
      USING ERRCODE = 'P0001';
  END IF;
  IF period_row.status <> 'OPEN' THEN
    RAISE EXCEPTION 'ACCOUNTING_PERIOD_NOT_OPEN: % is %; nothing can be posted in it', period_row.name, lower(period_row.status::text)
      USING ERRCODE = 'P0001';
  END IF;
  NEW.period_id := period_row.id;

  SELECT s.books_start_date INTO books_start FROM accounting_settings s WHERE s.company_id = NEW.company_id;
  IF books_start IS NOT NULL AND NEW.posting_date < books_start AND NEW.voucher_type <> 'OPENING' THEN
    RAISE EXCEPTION 'ACCOUNTING_BEFORE_BOOKS_START: % is before the books start on %', NEW.posting_date, books_start
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gl_vouchers_before_insert ON "gl_vouchers";
CREATE TRIGGER gl_vouchers_before_insert BEFORE INSERT ON "gl_vouchers"
  FOR EACH ROW EXECUTE FUNCTION gl_voucher_before_insert();

-- A line belongs to a voucher created in this same transaction (so lines can
-- never be added to a committed voucher), to the voucher's company, carries the
-- voucher's date, and posts to an active, unfrozen, non-group account of that company.
CREATE OR REPLACE FUNCTION gl_entry_before_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  voucher_row record;
  account_row record;
BEGIN
  SELECT v.company_id, v.posting_date, v.created_txid INTO voucher_row
  FROM gl_vouchers v WHERE v.id = NEW.voucher_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_MISSING: voucher % does not exist', NEW.voucher_id USING ERRCODE = 'P0001';
  END IF;
  IF voucher_row.created_txid <> txid_current() THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_CLOSED: lines can only be added in the transaction that created the voucher'
      USING ERRCODE = 'P0001';
  END IF;
  IF voucher_row.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'ACCOUNTING_COMPANY_MISMATCH: line and voucher belong to different companies' USING ERRCODE = 'P0001';
  END IF;
  NEW.posting_date := voucher_row.posting_date;

  SELECT a.company_id, a.is_group, a.is_active, a.is_frozen, a.code, a.name INTO account_row
  FROM gl_accounts a WHERE a.id = NEW.account_id;
  IF NOT FOUND OR account_row.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'ACCOUNTING_ACCOUNT_NOT_POSTABLE: account % is not in this company', NEW.account_id USING ERRCODE = 'P0001';
  END IF;
  IF account_row.is_group THEN
    RAISE EXCEPTION 'ACCOUNTING_ACCOUNT_NOT_POSTABLE: % % is a group; post to an account under it', account_row.code, account_row.name
      USING ERRCODE = 'P0001';
  END IF;
  IF NOT account_row.is_active OR account_row.is_frozen THEN
    RAISE EXCEPTION 'ACCOUNTING_ACCOUNT_NOT_POSTABLE: % % is % and takes no postings', account_row.code, account_row.name,
      CASE WHEN account_row.is_frozen THEN 'frozen' ELSE 'inactive' END
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gl_entries_before_insert ON "gl_entries";
CREATE TRIGGER gl_entries_before_insert BEFORE INSERT ON "gl_entries"
  FOR EACH ROW EXECUTE FUNCTION gl_entry_before_insert();

-- At commit, every voucher created in the transaction has at least two lines
-- and its debits equal its credits.
CREATE OR REPLACE FUNCTION gl_voucher_assert_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  line_count integer;
  total_debit numeric;
  total_credit numeric;
BEGIN
  SELECT count(*), coalesce(sum(e.debit), 0), coalesce(sum(e.credit), 0)
    INTO line_count, total_debit, total_credit
  FROM gl_entries e WHERE e.voucher_id = NEW.id;
  IF line_count < 2 OR total_debit <> total_credit OR total_debit = 0 THEN
    RAISE EXCEPTION 'ACCOUNTING_VOUCHER_UNBALANCED: voucher % has % lines, debits % and credits %', NEW.id, line_count, total_debit, total_credit
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS gl_vouchers_balanced ON "gl_vouchers";
CREATE CONSTRAINT TRIGGER gl_vouchers_balanced AFTER INSERT ON "gl_vouchers"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gl_voucher_assert_balanced();
