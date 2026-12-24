-- HR: how each person checks in, their check-ins, and what HR decides about them. The Owner gets attendance:private, the
-- right to see photos and map points; ADMIN and API keys do not. Idempotent.
--
-- Rollback: DROP TABLE hr_confirmed_ends, hr_punch_decisions, hr_punch_photos, hr_punch_points, hr_punches,
--     hr_check_in_rule_shops, hr_check_in_rules;
--   DROP TYPE "HrPunchVerdict", "HrPunchPhotoState", "HrPunchPlace", "HrPunchMark", "HrNoLocation", "HrPunchKind", "HrCheckInWay";
--   Older code ignores the new permission.

SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE roles SET permissions = permissions || '["attendance:private"]'::jsonb, updated_at = now()
WHERE name::text = 'OWNER' AND jsonb_typeof(permissions) = 'array' AND NOT permissions ? 'attendance:private';

SELECT set_config('app.allow_unscoped_access', '', false);

DO $$ BEGIN CREATE TYPE "HrCheckInWay" AS ENUM ('PHONE', 'HR_MARKS', 'NOT_NEEDED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPunchKind" AS ENUM ('IN', 'OUT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrNoLocation" AS ENUM ('DENIED', 'OFF', 'TIMEOUT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPunchMark" AS ENUM ('OUTSIDE', 'NO_LOCATION', 'POOR_LOCATION', 'FAKE_LOCATION', 'TIME_NOT_SURE', 'NEW_PHONE', 'NOT_BY_PHONE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPunchPlace" AS ENUM ('AT_SHOP', 'OUTSIDE', 'UNKNOWN'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPunchPhotoState" AS ENUM ('NONE', 'WAITING', 'HERE', 'NOT_KEPT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrPunchVerdict" AS ENUM ('ACCEPTED', 'REJECTED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A line holds until the next one. Without a line: by phone, at the home shop.
CREATE TABLE IF NOT EXISTS "hr_check_in_rules" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "way" "HrCheckInWay" NOT NULL,
    "outside" BOOLEAN NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    CONSTRAINT "hr_check_in_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_check_in_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_check_in_rules_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The shops allowed besides the home shop.
CREATE TABLE IF NOT EXISTS "hr_check_in_rule_shops" (
    "rule_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    CONSTRAINT "hr_check_in_rule_shops_pkey" PRIMARY KEY ("rule_id", "shop_id"),
    CONSTRAINT "hr_check_in_rule_shops_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "hr_check_in_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_check_in_rule_shops_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_check_in_rule_shops_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- A check-in or a check-out. key, kind, seconds_ago, time_sure, phone_time and no_location are as the phone sent them;
-- phone_time stays text, because its offset counts too and a wrong clock can show any year. "time" is when the tap was.
CREATE TABLE IF NOT EXISTS "hr_punches" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "kind" "HrPunchKind" NOT NULL,
    "seconds_ago" DOUBLE PRECISION NOT NULL,
    "time_sure" BOOLEAN NOT NULL,
    "phone_time" VARCHAR(40) NOT NULL,
    "no_location" "HrNoLocation",
    "device_id" VARCHAR(128) NOT NULL,
    "time" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "refused" BOOLEAN NOT NULL,
    "marks" "HrPunchMark"[] NOT NULL,
    "place" "HrPunchPlace" NOT NULL,
    "shop_id" UUID,
    "distance" INTEGER,
    "photo" "HrPunchPhotoState" NOT NULL,
    "phone_approved_at" TIMESTAMPTZ(6),
    CONSTRAINT "hr_punches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_punches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_punches_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_punches_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- The map point and the photo lie apart, so that they can be deleted alone. received_at is that of the check-in.
CREATE TABLE IF NOT EXISTS "hr_punch_points" (
    "punch_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION NOT NULL,
    "age_seconds" DOUBLE PRECISION NOT NULL,
    "mock" BOOLEAN NOT NULL,
    CONSTRAINT "hr_punch_points_pkey" PRIMARY KEY ("punch_id"),
    CONSTRAINT "hr_punch_points_punch_id_fkey" FOREIGN KEY ("punch_id") REFERENCES "hr_punches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_punch_points_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The row comes before the file, so an upload that broke off leaves no file without a row. The file is encrypted, and its
-- key is here, sealed with the vault.
CREATE TABLE IF NOT EXISTS "hr_punch_photos" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "punch_id" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "kept" BOOLEAN NOT NULL DEFAULT false,
    "storage_key" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "kek_id" VARCHAR(32) NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    CONSTRAINT "hr_punch_photos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_punch_photos_punch_id_fkey" FOREIGN KEY ("punch_id") REFERENCES "hr_punches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_punch_photos_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- What HR said about a check-in. The newest one counts.
CREATE TABLE IF NOT EXISTS "hr_punch_decisions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "punch_id" UUID NOT NULL,
    "verdict" "HrPunchVerdict" NOT NULL,
    "reason" VARCHAR(500),
    "decided_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by_id" UUID,
    CONSTRAINT "hr_punch_decisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_punch_decisions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_punch_decisions_punch_id_fkey" FOREIGN KEY ("punch_id") REFERENCES "hr_punches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_punch_decisions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- The automatic end of a day that HR confirmed.
CREATE TABLE IF NOT EXISTS "hr_confirmed_ends" (
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "company_id" UUID NOT NULL,
    "time" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_by_id" UUID,
    CONSTRAINT "hr_confirmed_ends_pkey" PRIMARY KEY ("employee_id", "date"),
    CONSTRAINT "hr_confirmed_ends_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_confirmed_ends_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_confirmed_ends_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_check_in_rules_company_id_idx" ON "hr_check_in_rules"("company_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_check_in_rules_employee_id_valid_from_key" ON "hr_check_in_rules"("employee_id", "valid_from");
CREATE INDEX IF NOT EXISTS "hr_check_in_rule_shops_shop_id_idx" ON "hr_check_in_rule_shops"("shop_id");
CREATE INDEX IF NOT EXISTS "hr_check_in_rule_shops_company_id_idx" ON "hr_check_in_rule_shops"("company_id");
-- Per employee: the same key of somebody else is another check-in, so an answer never tells that a key exists elsewhere.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_punches_employee_id_key_key" ON "hr_punches"("employee_id", "key");
CREATE INDEX IF NOT EXISTS "hr_punches_employee_id_time_idx" ON "hr_punches"("employee_id", "time");
-- How many arrived today.
CREATE INDEX IF NOT EXISTS "hr_punches_employee_id_received_at_idx" ON "hr_punches"("employee_id", "received_at");
CREATE INDEX IF NOT EXISTS "hr_punches_company_id_time_idx" ON "hr_punches"("company_id", "time");
CREATE INDEX IF NOT EXISTS "hr_punches_shop_id_idx" ON "hr_punches"("shop_id");
-- For the daily deletion, which goes over all companies.
CREATE INDEX IF NOT EXISTS "hr_punch_points_received_at_idx" ON "hr_punch_points"("received_at");
CREATE INDEX IF NOT EXISTS "hr_punch_points_company_id_idx" ON "hr_punch_points"("company_id");
CREATE INDEX IF NOT EXISTS "hr_punch_photos_punch_id_idx" ON "hr_punch_photos"("punch_id");
CREATE INDEX IF NOT EXISTS "hr_punch_photos_received_at_idx" ON "hr_punch_photos"("received_at");
CREATE INDEX IF NOT EXISTS "hr_punch_photos_company_id_idx" ON "hr_punch_photos"("company_id");
CREATE INDEX IF NOT EXISTS "hr_punch_decisions_punch_id_decided_at_idx" ON "hr_punch_decisions"("punch_id", "decided_at");
CREATE INDEX IF NOT EXISTS "hr_punch_decisions_company_id_idx" ON "hr_punch_decisions"("company_id");
CREATE INDEX IF NOT EXISTS "hr_punch_decisions_decided_by_id_idx" ON "hr_punch_decisions"("decided_by_id");
CREATE INDEX IF NOT EXISTS "hr_confirmed_ends_company_id_idx" ON "hr_confirmed_ends"("company_id");
CREATE INDEX IF NOT EXISTS "hr_confirmed_ends_confirmed_by_id_idx" ON "hr_confirmed_ends"("confirmed_by_id");

-- Tenant isolation (fail closed, company scoped), as for the roster.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_check_in_rules', 'hr_check_in_rule_shops', 'hr_punches', 'hr_punch_points', 'hr_punch_photos', 'hr_punch_decisions', 'hr_confirmed_ends'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
