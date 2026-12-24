-- HR: where a shop is and how strict its check-in is, shifts with their times by date, and holidays per shop. Idempotent.
--
-- Rollback: DROP TABLE hr_holiday_shops, hr_holidays, shift_versions, shifts, hr_shop_rules;
--   DROP TYPE "HrCheckInRule", "HrHolidayKind";

DO $$ BEGIN CREATE TYPE "HrCheckInRule" AS ENUM ('FLAG', 'REFUSE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrHolidayKind" AS ENUM ('NATIONAL', 'FESTIVAL'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The shop is the key: one row per shop.
CREATE TABLE IF NOT EXISTS "hr_shop_rules" (
    "shop_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "latitude" DECIMAL(9,7),
    "longitude" DECIMAL(10,7),
    "radius" SMALLINT NOT NULL DEFAULT 100,
    "outside" "HrCheckInRule" NOT NULL DEFAULT 'FLAG',
    "no_location" "HrCheckInRule" NOT NULL DEFAULT 'FLAG',
    "attendance_from" DATE,
    CONSTRAINT "hr_shop_rules_pkey" PRIMARY KEY ("shop_id"),
    CONSTRAINT "hr_shop_rules_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_shop_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_shop_rules_location_check" CHECK (("latitude" IS NULL) = ("longitude" IS NULL) AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
    CONSTRAINT "hr_shop_rules_radius_check" CHECK ("radius" BETWEEN 50 AND 1000)
);

CREATE TABLE IF NOT EXISTS "shifts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shifts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Times are minutes after midnight in the company's time zone. An end before the start is on the next day.
CREATE TABLE IF NOT EXISTS "shift_versions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "starts" SMALLINT NOT NULL,
    "ends" SMALLINT NOT NULL,
    "rest_from" SMALLINT,
    "rest_to" SMALLINT,
    "grace_minutes" SMALLINT NOT NULL DEFAULT 0,
    "valid_from" DATE,
    CONSTRAINT "shift_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shift_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "shift_versions_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "shift_versions_times_check" CHECK ("starts" BETWEEN 0 AND 1439 AND "ends" BETWEEN 0 AND 1439 AND "starts" <> "ends"),
    CONSTRAINT "shift_versions_rest_check" CHECK (("rest_from" IS NULL) = ("rest_to" IS NULL) AND "rest_from" BETWEEN 0 AND 1439 AND "rest_to" BETWEEN 0 AND 1439 AND "rest_from" <> "rest_to"),
    CONSTRAINT "shift_versions_grace_check" CHECK ("grace_minutes" BETWEEN 0 AND 120)
);

CREATE TABLE IF NOT EXISTS "hr_holidays" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" "HrHolidayKind" NOT NULL,
    "all_shops" BOOLEAN NOT NULL,
    CONSTRAINT "hr_holidays_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_holidays_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The shops of a holiday that is not for all of them.
CREATE TABLE IF NOT EXISTS "hr_holiday_shops" (
    "holiday_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    CONSTRAINT "hr_holiday_shops_pkey" PRIMARY KEY ("holiday_id", "shop_id"),
    CONSTRAINT "hr_holiday_shops_holiday_id_fkey" FOREIGN KEY ("holiday_id") REFERENCES "hr_holidays"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_holiday_shops_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_holiday_shops_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_shop_rules_company_id_idx" ON "hr_shop_rules"("company_id");
CREATE INDEX IF NOT EXISTS "shifts_company_id_idx" ON "shifts"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "shifts_name_in_use_key" ON "shifts"("company_id", lower("name")) WHERE NOT "archived";
CREATE INDEX IF NOT EXISTS "shift_versions_company_id_idx" ON "shift_versions"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "shift_versions_shift_id_valid_from_key" ON "shift_versions"("shift_id", "valid_from");
-- NULLs are all different for the index above.
CREATE UNIQUE INDEX IF NOT EXISTS "shift_versions_one_first_key" ON "shift_versions"("shift_id") WHERE "valid_from" IS NULL;
CREATE INDEX IF NOT EXISTS "hr_holidays_company_id_date_idx" ON "hr_holidays"("company_id", "date");
CREATE INDEX IF NOT EXISTS "hr_holiday_shops_shop_id_idx" ON "hr_holiday_shops"("shop_id");
CREATE INDEX IF NOT EXISTS "hr_holiday_shops_company_id_idx" ON "hr_holiday_shops"("company_id");

-- Tenant isolation (fail closed, company scoped), as for staff_phones.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_shop_rules', 'shifts', 'shift_versions', 'hr_holidays', 'hr_holiday_shops'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
