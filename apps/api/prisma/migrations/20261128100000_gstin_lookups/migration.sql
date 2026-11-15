-- GSTIN lookups through the GST portal provider (accounting roadmap slice 4.5c).
--
-- What the portal last reported for each GSTIN a company checked (names, status, registration type, constitution,
-- principal place, dates), so a check within a week is answered from here instead of another call.

CREATE TABLE IF NOT EXISTS "gstin_lookups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "trade_name" TEXT,
    "status" TEXT NOT NULL,
    "registration_type" TEXT,
    "constitution" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state_code" TEXT,
    "pincode" TEXT,
    "registered_on" DATE,
    "cancelled_on" DATE,
    "provider" TEXT NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gstin_lookups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gstin_lookups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "gstin_lookups_company_id_gstin_key" ON "gstin_lookups"("company_id", "gstin");

-- Fail-closed tenant isolation, as for the other company tables.
DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
BEGIN
  EXECUTE 'ALTER TABLE gstin_lookups ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_gstin_lookups_company ON gstin_lookups';
  EXECUTE format('CREATE POLICY rls_gstin_lookups_company ON gstin_lookups USING %s WITH CHECK %s', cond, cond);
  EXECUTE 'ALTER TABLE gstin_lookups FORCE ROW LEVEL SECURITY';
END $$;
