-- HR: leave types with their rules by date, the ledger of leave days, and which files with opening balances were saved. It
-- writes no rows. Idempotent.
--
-- Going back: switch hr-leave off, then deploy the older server. The tables can stay: it does not know them. DROP them only
-- while no company has a line, because the balances stand nowhere else:
--   DROP TABLE hr_leave_imports, hr_leave_lines, hr_leave_type_versions, hr_leave_types;
--   DROP TYPE "HrLeaveLineKind", "HrLeaveJoining", "HrLeaveCredit", "HrLeaveKind";

DO $$ BEGIN CREATE TYPE "HrLeaveKind" AS ENUM ('EARNED', 'SICK', 'CASUAL', 'MATERNITY', 'DAY_OFF_OWED', 'UNPAID', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLeaveCredit" AS ENUM ('YEARLY', 'MONTHLY', 'NONE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLeaveJoining" AS ENUM ('ALL', 'MONTHS_LEFT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLeaveLineKind" AS ENUM ('OPENING', 'CREDIT', 'TAKEN', 'RETURNED', 'ADJUSTED', 'CARRIED_OVER', 'LAPSED', 'PAID_OUT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The kind never changes: what the law gives at least hangs on it. key: made once by the page, empty for the types that are
-- there from the start. restored_on: the day it came back from the archive; it counts from then on like a new one.
CREATE TABLE IF NOT EXISTS "hr_leave_types" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "key" UUID,
    "kind" "HrLeaveKind" NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "short_name" VARCHAR(20) NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "restored_on" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "changed_by_id" UUID,
    "changed_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_leave_types_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_leave_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Rules hold until the next ones; without a day they hold from any day. No carry_over: no limit. No for_whom: everybody.
CREATE TABLE IF NOT EXISTS "hr_leave_type_versions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "valid_from" DATE,
    "credit" "HrLeaveCredit" NOT NULL,
    "days" DECIMAL(4,1) NOT NULL,
    "after_months" SMALLINT NOT NULL,
    "joining" "HrLeaveJoining" NOT NULL,
    "carry_over" SMALLINT,
    "half_days" BOOLEAN NOT NULL,
    "for_whom" "EmploymentType"[] NOT NULL DEFAULT ARRAY[]::"EmploymentType"[],
    "only_hr" BOOLEAN NOT NULL,
    CONSTRAINT "hr_leave_type_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_leave_type_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_type_versions_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "hr_leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_type_versions_days_check" CHECK ("days" BETWEEN 0 AND 365 AND "days" * 2 = trunc("days" * 2) AND ("credit" = 'NONE') = ("days" = 0)),
    CONSTRAINT "hr_leave_type_versions_limits_check" CHECK ("after_months" BETWEEN 0 AND 12 AND "carry_over" BETWEEN 0 AND 365)
);

-- Rows are only added. The balance is their sum and is stored nowhere. entered_by_id is empty for the server, and a plain
-- id: a foreign key that empties it would be an update, which the trigger refuses.
CREATE TABLE IF NOT EXISTS "hr_leave_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "days" DECIMAL(5,2) NOT NULL,
    "kind" "HrLeaveLineKind" NOT NULL,
    "key" VARCHAR(80),
    "reason" VARCHAR(500),
    "give_by" DATE,
    "entered_by_id" UUID,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_leave_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_leave_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_leave_lines_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Checked at the end of the statement: deleting a company takes both, and nothing else deletes a type with lines.
    CONSTRAINT "hr_leave_lines_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "hr_leave_types"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    -- LAPSED can be a plus, too: leave of the old year that is recorded late takes a day that had lapsed.
    CONSTRAINT "hr_leave_lines_days_check" CHECK (CASE "kind" WHEN 'OPENING' THEN "days" BETWEEN 0 AND 365 WHEN 'TAKEN' THEN "days" < 0 WHEN 'RETURNED' THEN "days" > 0 ELSE "days" <> 0 END),
    CONSTRAINT "hr_leave_lines_reason_check" CHECK ("kind" <> 'ADJUSTED' OR "reason" IS NOT NULL)
);

-- Numbers only: no names, no rows and no file name.
CREATE TABLE IF NOT EXISTS "hr_leave_imports" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "people" INTEGER NOT NULL,
    "changed" INTEGER NOT NULL,
    "saved_by_id" UUID,
    "saved_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_leave_imports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_leave_imports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_types_company_id_key_key" ON "hr_leave_types"("company_id", "key");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_types_name_in_use_key" ON "hr_leave_types"("company_id", lower("name")) WHERE NOT "archived";
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_types_short_name_in_use_key" ON "hr_leave_types"("company_id", lower("short_name")) WHERE NOT "archived";
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_types_kind_in_use_key" ON "hr_leave_types"("company_id", "kind") WHERE NOT "archived" AND "kind" <> 'OTHER';
CREATE INDEX IF NOT EXISTS "hr_leave_type_versions_company_id_idx" ON "hr_leave_type_versions"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_type_versions_type_id_valid_from_key" ON "hr_leave_type_versions"("type_id", "valid_from");
-- NULLs are all different for the index above.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_type_versions_one_first_key" ON "hr_leave_type_versions"("type_id") WHERE "valid_from" IS NULL;
CREATE INDEX IF NOT EXISTS "hr_leave_lines_company_id_idx" ON "hr_leave_lines"("company_id");
CREATE INDEX IF NOT EXISTS "hr_leave_lines_type_id_idx" ON "hr_leave_lines"("type_id");
-- Nobody gets the same credit or the same opening balance twice. Lines without a key are all different.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_lines_employee_id_type_id_key_key" ON "hr_leave_lines"("employee_id", "type_id", "key");
-- The same key again gives the stored answer.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_leave_imports_company_id_key_key" ON "hr_leave_imports"("company_id", "key");

DROP TRIGGER IF EXISTS trg_hr_leave_lines_append_only ON "hr_leave_lines";
CREATE TRIGGER trg_hr_leave_lines_append_only
  BEFORE UPDATE OR DELETE ON "hr_leave_lines"
  FOR EACH ROW EXECUTE FUNCTION trg_append_only_ledger();

-- Tenant isolation (fail closed, company scoped), as for hr_job_lines.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_leave_types', 'hr_leave_type_versions', 'hr_leave_lines', 'hr_leave_imports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
