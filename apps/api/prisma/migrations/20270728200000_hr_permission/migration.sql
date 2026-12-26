-- HR: permission to be away for some of a shift. One new table beside hr_requests, and two columns that keep the times of one that
-- became half a day of leave. Nothing old is changed. Idempotent.
--
-- Going back: deploy the older server, which does not know the table: approved permission then no longer counts in the result of a
-- day. Decide what waits before that. SELECT set_config('app.allow_unscoped_access', 'true', false); DROP TABLE hr_permission_requests; DELETE FROM hr_requests WHERE kind = 'PERMISSION';
-- ALTER TABLE hr_leave_requests DROP COLUMN asked_from, DROP COLUMN asked_to; loses what was asked for here.

-- Only of half a day that was asked for as permission. First of all: the older server also takes hr_leave_requests before hr_requests, so
-- the two cannot wait for each other.
ALTER TABLE "hr_leave_requests" ADD COLUMN IF NOT EXISTS "asked_from" INTEGER, ADD COLUMN IF NOT EXISTS "asked_to" INTEGER;
ALTER TABLE "hr_leave_requests" DROP CONSTRAINT IF EXISTS "hr_leave_requests_asked_check";
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_asked_check" CHECK (
    ("asked_from" IS NULL AND "asked_to" IS NULL) OR ("asked_from" BETWEEN 0 AND 1439 AND "asked_to" BETWEEN 0 AND 1439 AND "part" <> 'WHOLE')
);

-- from_minute and to_minute are minutes after midnight, as the clocks show. One before the start of the shift is on the next day.
-- longest_minutes and per_month: the limits of the day on which the server had it. month_used: the month had no permission left,
-- so all of it is unpaid.
CREATE TABLE IF NOT EXISTS "hr_permission_requests" (
    "request_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "from_minute" INTEGER NOT NULL,
    "to_minute" INTEGER NOT NULL,
    "longest_minutes" INTEGER NOT NULL,
    "per_month" INTEGER NOT NULL,
    "paid_minutes" INTEGER NOT NULL,
    "unpaid_minutes" INTEGER NOT NULL,
    "month_used" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "hr_permission_requests_pkey" PRIMARY KEY ("request_id"),
    CONSTRAINT "hr_permission_requests_times_check" CHECK ("from_minute" BETWEEN 0 AND 1439 AND "to_minute" BETWEEN 0 AND 1439 AND "from_minute" <> "to_minute"),
    CONSTRAINT "hr_permission_requests_minutes_check" CHECK ("paid_minutes" >= 0 AND "unpaid_minutes" >= 0 AND "paid_minutes" + "unpaid_minutes" > 0 AND ("paid_minutes" = 0 OR NOT "month_used")),
    CONSTRAINT "hr_permission_requests_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_permission_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_permission_requests_company_id_date_idx" ON "hr_permission_requests"("company_id", "date");

-- Tenant isolation (fail closed, company scoped), as for the other tables of requests.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl constant text := 'hr_permission_requests';
BEGIN
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
  EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
END $$;
