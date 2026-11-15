-- Recurring journals (accounting roadmap slice 6.6): a journal made again on a schedule (monthly rent, salaries
-- provisions, depreciation), posted (or sent for approval, or left as a draft) when each date comes, by a nightly job.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'RecurringFrequency') THEN
    CREATE TYPE "RecurringFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'RecurringJournalStatus') THEN
    CREATE TYPE "RecurringJournalStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ENDED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'RecurringRunStatus') THEN
    CREATE TYPE "RecurringRunStatus" AS ENUM ('POSTED', 'PENDING_APPROVAL', 'DRAFT', 'FAILED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "recurring_journals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "entry_type" "JournalEntryType" NOT NULL DEFAULT 'JOURNAL',
    "reference" TEXT,
    "remarks" TEXT,
    "frequency" "RecurringFrequency" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "repeat_on_last_day" BOOLEAN NOT NULL DEFAULT false,
    "post_automatically" BOOLEAN NOT NULL DEFAULT true,
    "approver_id" UUID,
    "status" "RecurringJournalStatus" NOT NULL DEFAULT 'ACTIVE',
    "next_run_date" DATE,
    "last_run_date" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    CONSTRAINT "recurring_journals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recurring_journals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "recurring_journals_company_id_name_key" ON "recurring_journals"("company_id", "name");
CREATE INDEX IF NOT EXISTS "recurring_journals_company_id_status_next_run_date_idx" ON "recurring_journals"("company_id", "status", "next_run_date");

CREATE TABLE IF NOT EXISTS "recurring_journal_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recurring_journal_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "shop_id" UUID,
    "cost_center_id" UUID,
    "party_type" "GlPartyType",
    "party_id" UUID,
    "debit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "remarks" TEXT,
    CONSTRAINT "recurring_journal_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recurring_journal_lines_recurring_journal_id_fkey" FOREIGN KEY ("recurring_journal_id") REFERENCES "recurring_journals"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recurring_journal_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recurring_journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "recurring_journal_lines_recurring_journal_id_line_no_key" ON "recurring_journal_lines"("recurring_journal_id", "line_no");

CREATE TABLE IF NOT EXISTS "recurring_journal_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recurring_journal_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "occurrence_date" DATE NOT NULL,
    "status" "RecurringRunStatus" NOT NULL,
    "journal_entry_id" UUID,
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "recurring_journal_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recurring_journal_runs_recurring_journal_id_fkey" FOREIGN KEY ("recurring_journal_id") REFERENCES "recurring_journals"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recurring_journal_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- A draft the run made can be deleted by hand; the run stays, without its journal.
    CONSTRAINT "recurring_journal_runs_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entry_header"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- Each date of a schedule is made once, however many runs (the nightly job, "Run what is due") reach it.
CREATE UNIQUE INDEX IF NOT EXISTS "recurring_journal_runs_recurring_journal_id_occurrence_date_key" ON "recurring_journal_runs"("recurring_journal_id", "occurrence_date");
CREATE INDEX IF NOT EXISTS "recurring_journal_runs_company_id_created_at_idx" ON "recurring_journal_runs"("company_id", "created_at");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['recurring_journals', 'recurring_journal_lines', 'recurring_journal_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
