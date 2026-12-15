-- A feature unlocked for one workspace as a deal, on top of its plan (Control Center PR 2).
-- One row per workspace and feature; revoking keeps the row (revoked_at) so the history stays readable.

CREATE TABLE "company_feature_grants" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "feature" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "ends_at" TIMESTAMPTZ(6),
    "granted_by_email" TEXT NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_email" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_feature_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_feature_grants_reason_check" CHECK (length(btrim("reason")) BETWEEN 3 AND 500)
);
CREATE UNIQUE INDEX "company_feature_grants_company_id_feature_key" ON "company_feature_grants"("company_id", "feature");
ALTER TABLE "company_feature_grants" ADD CONSTRAINT "company_feature_grants_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
BEGIN
  -- The workspace reads its own grants (plan checks run in its context); only platform admins write them.
  EXECUTE 'ALTER TABLE company_feature_grants ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_company_feature_grants_company ON company_feature_grants';
  EXECUTE format('CREATE POLICY rls_company_feature_grants_company ON company_feature_grants USING (%s OR company_id = %s) WITH CHECK (%s)', unscoped, company, unscoped);
  EXECUTE 'ALTER TABLE company_feature_grants FORCE ROW LEVEL SECURITY';
END $$;
