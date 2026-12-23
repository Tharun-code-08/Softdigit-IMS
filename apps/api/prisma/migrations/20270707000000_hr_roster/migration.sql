-- HR: the usual shift of each employee, the days that differ from it, and the shop of each employee by date. Idempotent.
--
-- Rollback: DROP TABLE hr_roster_days, hr_usual_shifts, hr_home_shops;

-- A line holds until the next one. Weekly days off are 0 (Sunday) to 6 (Saturday), in order, at most three.
CREATE TABLE IF NOT EXISTS "hr_usual_shifts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "shift_id" UUID NOT NULL,
    "weekly_offs" SMALLINT[] NOT NULL,
    CONSTRAINT "hr_usual_shifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_usual_shifts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_usual_shifts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_usual_shifts_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- A missing second or third day compares as NULL, which a check lets pass.
    CONSTRAINT "hr_usual_shifts_weekly_offs_check" CHECK (
      "weekly_offs" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::SMALLINT[] AND cardinality("weekly_offs") <= 3
      AND "weekly_offs"[1] < "weekly_offs"[2] AND "weekly_offs"[2] < "weekly_offs"[3]
    )
);

-- No shift means a day off. Deleting a shift therefore takes the day away; it must not become a day off.
CREATE TABLE IF NOT EXISTS "hr_roster_days" (
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "company_id" UUID NOT NULL,
    "shift_id" UUID,
    CONSTRAINT "hr_roster_days_pkey" PRIMARY KEY ("employee_id", "date"),
    CONSTRAINT "hr_roster_days_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_roster_days_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_roster_days_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- No first day: the line holds from any day. No shop: the person belongs to none, as employees.shop_id says it.
CREATE TABLE IF NOT EXISTS "hr_home_shops" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "valid_from" DATE,
    "shop_id" UUID,
    CONSTRAINT "hr_home_shops_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_home_shops_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_home_shops_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_home_shops_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_usual_shifts_company_id_idx" ON "hr_usual_shifts"("company_id");
CREATE INDEX IF NOT EXISTS "hr_usual_shifts_shift_id_idx" ON "hr_usual_shifts"("shift_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_usual_shifts_employee_id_valid_from_key" ON "hr_usual_shifts"("employee_id", "valid_from");
CREATE INDEX IF NOT EXISTS "hr_roster_days_company_id_idx" ON "hr_roster_days"("company_id");
CREATE INDEX IF NOT EXISTS "hr_roster_days_shift_id_date_idx" ON "hr_roster_days"("shift_id", "date");
CREATE INDEX IF NOT EXISTS "hr_home_shops_company_id_idx" ON "hr_home_shops"("company_id");
CREATE INDEX IF NOT EXISTS "hr_home_shops_shop_id_idx" ON "hr_home_shops"("shop_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_home_shops_employee_id_valid_from_key" ON "hr_home_shops"("employee_id", "valid_from");
-- NULLs are all different for the index above.
CREATE UNIQUE INDEX IF NOT EXISTS "hr_home_shops_one_first_key" ON "hr_home_shops"("employee_id") WHERE "valid_from" IS NULL;

-- Tenant isolation (fail closed, company scoped), as for shifts.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_usual_shifts', 'hr_roster_days', 'hr_home_shops'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;

-- Everybody there is starts with the shop they have, from any day. The older server that still runs during the release
-- writes no lines; the new one takes employees.shop_id for a person without any. Changes to employees wait meanwhile: 5 seconds for 100,000 of them.
SELECT set_config('app.allow_unscoped_access', 'true', false);

INSERT INTO "hr_home_shops" ("id", "company_id", "employee_id", "valid_from", "shop_id")
SELECT gen_random_uuid(), e."company_id", e."id", NULL, e."shop_id"
FROM "employees" e
WHERE NOT EXISTS (SELECT 1 FROM "hr_home_shops" h WHERE h."employee_id" = e."id");

SELECT set_config('app.allow_unscoped_access', '', false);
