-- HR: closing a month. The locks, the copy of each day and of each person at that moment, and what HR changes about a day of a
-- month that is paid. New tables only, nothing old is changed. Idempotent.
--
-- Going back: deploy the older server, which does not know the locks: then days of closed months can change again. The copies stay
-- as they are. DROP TABLE hr_paid_day_changes, hr_locked_people, hr_locked_days, hr_month_locks; loses what was closed.

-- employee_id empty: a lock for everybody. key: made once by the page, so one that is sent twice closes once.
CREATE TABLE IF NOT EXISTS "hr_month_locks" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "employee_id" UUID,
    "key" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "locked_at" TIMESTAMPTZ(6) NOT NULL,
    "locked_by_id" UUID,
    "reopened_at" TIMESTAMPTZ(6),
    "reopened_by_id" UUID,
    "reopen_reason" VARCHAR(500),
    CONSTRAINT "hr_month_locks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_month_locks_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "hr_month_locks_reopened_check" CHECK (("reopened_at" IS NULL) = ("reopen_reason" IS NULL) AND ("reopened_at" IS NOT NULL OR "reopened_by_id" IS NULL)),
    CONSTRAINT "hr_month_locks_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_month_locks_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_month_locks_locked_by_id_fkey" FOREIGN KEY ("locked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_month_locks_reopened_by_id_fkey" FOREIGN KEY ("reopened_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- At most one lock for everybody holds in a month. One person can have several: after a last day that moved, the new days get their own.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_month_locks_standing_key" ON "hr_month_locks"("company_id", "month") WHERE "employee_id" IS NULL AND "reopened_at" IS NULL;
CREATE INDEX IF NOT EXISTS "hr_month_locks_company_id_month_idx" ON "hr_month_locks"("company_id", "month");
CREATE INDEX IF NOT EXISTS "hr_month_locks_employee_id_idx" ON "hr_month_locks"("employee_id");
CREATE INDEX IF NOT EXISTS "hr_month_locks_locked_by_id_idx" ON "hr_month_locks"("locked_by_id");
CREATE INDEX IF NOT EXISTS "hr_month_locks_reopened_by_id_idx" ON "hr_month_locks"("reopened_by_id");

-- One line for each person and day on which the person works here. day and pay are LockedDay and PayDay of the server, as they were
-- at that moment; format says which form they have. standing: false once the lock was reopened. Nothing else ever changes here.
CREATE TABLE IF NOT EXISTS "hr_locked_days" (
    "lock_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID,
    "format" SMALLINT NOT NULL DEFAULT 1,
    "day" JSONB NOT NULL,
    "pay" JSONB NOT NULL,
    "standing" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "hr_locked_days_pkey" PRIMARY KEY ("lock_id", "employee_id", "date"),
    CONSTRAINT "hr_locked_days_lock_id_fkey" FOREIGN KEY ("lock_id") REFERENCES "hr_month_locks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_locked_days_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_locked_days_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hr_locked_days_standing_key" ON "hr_locked_days"("employee_id", "date") WHERE "standing";
CREATE INDEX IF NOT EXISTS "hr_locked_days_company_id_date_idx" ON "hr_locked_days"("company_id", "date");

-- The sums of a person, and what they had of each type of leave on the last day.
CREATE TABLE IF NOT EXISTS "hr_locked_people" (
    "lock_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sums" JSONB NOT NULL,
    "leave" JSONB NOT NULL,
    CONSTRAINT "hr_locked_people_pkey" PRIMARY KEY ("lock_id", "employee_id"),
    CONSTRAINT "hr_locked_people_lock_id_fkey" FOREIGN KEY ("lock_id") REFERENCES "hr_month_locks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_locked_people_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_locked_people_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_locked_people_employee_id_idx" ON "hr_locked_people"("employee_id");
CREATE INDEX IF NOT EXISTS "hr_locked_people_company_id_idx" ON "hr_locked_people"("company_id");

-- What HR changes about a day of a month that is paid. The copy never changes. The newest line of a day that was not taken back counts.
CREATE TABLE IF NOT EXISTS "hr_paid_day_changes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "first" VARCHAR(20) NOT NULL,
    "second" VARCHAR(20) NOT NULL,
    "pay" JSONB NOT NULL,
    "request_id" UUID,
    "reason" VARCHAR(500) NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL,
    "entered_by_id" UUID,
    "taken_back_at" TIMESTAMPTZ(6),
    "taken_back_by_id" UUID,
    CONSTRAINT "hr_paid_day_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_paid_day_changes_halves_check" CHECK ("first" IN ('PRESENT', 'ABSENT', 'LEAVE', 'UNPAID_LEAVE', 'OFF', 'HOLIDAY') AND "second" IN ('PRESENT', 'ABSENT', 'LEAVE', 'UNPAID_LEAVE', 'OFF', 'HOLIDAY')),
    CONSTRAINT "hr_paid_day_changes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_paid_day_changes_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_paid_day_changes_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_paid_day_changes_entered_by_id_fkey" FOREIGN KEY ("entered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_paid_day_changes_taken_back_by_id_fkey" FOREIGN KEY ("taken_back_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_paid_day_changes_employee_id_date_idx" ON "hr_paid_day_changes"("employee_id", "date");
CREATE INDEX IF NOT EXISTS "hr_paid_day_changes_company_id_date_idx" ON "hr_paid_day_changes"("company_id", "date");
CREATE INDEX IF NOT EXISTS "hr_paid_day_changes_request_id_idx" ON "hr_paid_day_changes"("request_id");
CREATE INDEX IF NOT EXISTS "hr_paid_day_changes_entered_by_id_idx" ON "hr_paid_day_changes"("entered_by_id");
CREATE INDEX IF NOT EXISTS "hr_paid_day_changes_taken_back_by_id_idx" ON "hr_paid_day_changes"("taken_back_by_id");

-- Tenant isolation (fail closed, company scoped), as for the other tables of attendance.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_month_locks', 'hr_locked_days', 'hr_locked_people', 'hr_paid_day_changes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
