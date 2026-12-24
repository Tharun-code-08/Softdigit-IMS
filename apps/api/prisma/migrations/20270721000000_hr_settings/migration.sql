-- HR: the settings of a company with their start days, and how often each setting and each department was changed;
-- and when a signed-out phone was forgotten with its login. Idempotent.
--
-- Rollback: DROP TABLE hr_setting_versions, hr_company_rules;
--   ALTER TABLE departments DROP COLUMN version, DROP COLUMN updated_by_id;
--   DELETE FROM staff_phones WHERE forgotten_at IS NOT NULL; ALTER TABLE staff_phones DROP COLUMN forgotten_at;

-- A line holds until the next one of the same key. Without a line: the start value, which stands in the code.
CREATE TABLE IF NOT EXISTS "hr_company_rules" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "value" JSONB NOT NULL,
    "valid_from" DATE NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "set_by_id" UUID NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hr_company_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_company_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Apart from the lines, because a line that is taken back goes.
CREATE TABLE IF NOT EXISTS "hr_setting_versions" (
    "company_id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "version" INTEGER NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_setting_versions_pkey" PRIMARY KEY ("company_id", "key"),
    CONSTRAINT "hr_setting_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "departments" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "departments" ADD COLUMN IF NOT EXISTS "updated_by_id" UUID;
ALTER TABLE "staff_phones" ADD COLUMN IF NOT EXISTS "forgotten_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_company_rules_company_id_key_valid_from_key" ON "hr_company_rules"("company_id", "key", "valid_from");

-- Tenant isolation (fail closed, company scoped), as for the check-in.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_company_rules', 'hr_setting_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
