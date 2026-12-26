-- HR: how much of the extra time HR confirmed, and what people get for work on a paid holiday. Two new tables, nothing old is changed. Idempotent.
--
-- Going back: deploy the older server, which does not know the tables. Days off that were given for a holiday stay in the roster.
-- DROP TABLE hr_extra_time, hr_holiday_work; DROP TYPE "HrExtraPart", "HrHolidayChoice", "HrChoiceMadeBy"; loses what HR entered here.

DO $$ BEGIN CREATE TYPE "HrExtraPart" AS ENUM ('DAY', 'WEEK'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrHolidayChoice" AS ENUM ('DOUBLE_PAY', 'OTHER_DAY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrChoiceMadeBy" AS ENUM ('PERSON', 'NONE_MADE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Lines are only added, and the newest one of a day and a part counts. No trigger holds that: deleting an employee removes their
-- lines, and deleting a login empties confirmed_by_id. found and confirmed are minutes. The part of a week stands on its Saturday.
CREATE TABLE IF NOT EXISTS "hr_extra_time" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "part" "HrExtraPart" NOT NULL,
    "found" INTEGER NOT NULL,
    "confirmed" INTEGER NOT NULL,
    "reason" VARCHAR(500),
    "confirmed_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_by_id" UUID,
    CONSTRAINT "hr_extra_time_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_extra_time_minutes_check" CHECK ("found" > 0 AND "confirmed" BETWEEN 0 AND "found"),
    CONSTRAINT "hr_extra_time_reason_check" CHECK ("confirmed" = "found" OR "reason" IS NOT NULL),
    CONSTRAINT "hr_extra_time_week_check" CHECK ("part" = 'DAY' OR EXTRACT(DOW FROM "date") = 6),
    CONSTRAINT "hr_extra_time_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_extra_time_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_extra_time_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_extra_time_employee_id_date_idx" ON "hr_extra_time"("employee_id", "date");
CREATE INDEX IF NOT EXISTS "hr_extra_time_company_id_confirmed_at_idx" ON "hr_extra_time"("company_id", "confirmed_at");
CREATE INDEX IF NOT EXISTS "hr_extra_time_confirmed_by_id_idx" ON "hr_extra_time"("confirmed_by_id");

-- A line is written once and later only marked as taken back. Without a choice of the person it is double pay.
-- shift_before_id: the shift the roster gave the other day by itself, empty when it was the usual one.
CREATE TABLE IF NOT EXISTS "hr_holiday_work" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "choice" "HrHolidayChoice" NOT NULL,
    "made_by" "HrChoiceMadeBy" NOT NULL,
    "other_day" DATE,
    "shift_before_id" UUID,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    "entered_by_id" UUID,
    "taken_back_at" TIMESTAMPTZ(6),
    "taken_back_by_id" UUID,
    "day_off_kept" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "hr_holiday_work_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_holiday_work_made_by_check" CHECK ("made_by" = 'PERSON' OR "choice" = 'DOUBLE_PAY'),
    CONSTRAINT "hr_holiday_work_other_day_check" CHECK (("choice" = 'OTHER_DAY') = ("other_day" IS NOT NULL) AND ("other_day" IS NULL OR ("other_day" <> "date" AND abs("other_day" - "date") <= 3))),
    CONSTRAINT "hr_holiday_work_shift_before_check" CHECK ("shift_before_id" IS NULL OR "other_day" IS NOT NULL),
    CONSTRAINT "hr_holiday_work_taken_back_check" CHECK ("taken_back_at" IS NOT NULL OR ("taken_back_by_id" IS NULL AND NOT "day_off_kept")),
    CONSTRAINT "hr_holiday_work_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_holiday_work_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_holiday_work_shift_before_id_fkey" FOREIGN KEY ("shift_before_id") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_holiday_work_entered_by_id_fkey" FOREIGN KEY ("entered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_holiday_work_taken_back_by_id_fkey" FOREIGN KEY ("taken_back_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- One choice that counts for a day of work, and one for a day off.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_holiday_work_standing_key" ON "hr_holiday_work"("employee_id", "date") WHERE "taken_back_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "hr_holiday_work_standing_other_day_key" ON "hr_holiday_work"("employee_id", "other_day") WHERE "taken_back_at" IS NULL;
CREATE INDEX IF NOT EXISTS "hr_holiday_work_employee_id_date_idx" ON "hr_holiday_work"("employee_id", "date");
CREATE INDEX IF NOT EXISTS "hr_holiday_work_company_id_entered_at_idx" ON "hr_holiday_work"("company_id", "entered_at");
CREATE INDEX IF NOT EXISTS "hr_holiday_work_shift_before_id_idx" ON "hr_holiday_work"("shift_before_id");
CREATE INDEX IF NOT EXISTS "hr_holiday_work_entered_by_id_idx" ON "hr_holiday_work"("entered_by_id");
CREATE INDEX IF NOT EXISTS "hr_holiday_work_taken_back_by_id_idx" ON "hr_holiday_work"("taken_back_by_id");

-- Tenant isolation (fail closed, company scoped), as for the other tables of attendance.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_extra_time', 'hr_holiday_work'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
