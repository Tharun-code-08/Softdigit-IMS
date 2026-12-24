-- HR: what the Owner still has to be told of a line of the HR history. Idempotent.
--
-- Rollback: DROP TABLE hr_owner_alerts; DROP TYPE "HrOwnerAlertKind";

DO $$ BEGIN CREATE TYPE "HrOwnerAlertKind" AS ENUM ('BANK', 'PAY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "hr_owner_alerts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "history_id" UUID NOT NULL,
    "kind" "HrOwnerAlertKind" NOT NULL,
    "marked" BOOLEAN NOT NULL,
    "told_at" TIMESTAMPTZ(6),
    "mailed_at" TIMESTAMPTZ(6),
    "mail_tries" SMALLINT NOT NULL DEFAULT 0,
    "mail_next_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hr_owner_alerts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_owner_alerts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_owner_alerts_history_id_fkey" FOREIGN KEY ("history_id") REFERENCES "hr_history"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "hr_owner_alerts_history_id_kind_key" ON "hr_owner_alerts"("history_id", "kind");
CREATE INDEX IF NOT EXISTS "hr_owner_alerts_company_id_kind_mailed_at_idx" ON "hr_owner_alerts"("company_id", "kind", "mailed_at");
CREATE INDEX IF NOT EXISTS "hr_owner_alerts_created_at_idx" ON "hr_owner_alerts"("created_at");

-- Tenant isolation (fail closed, company scoped), as for hr_notices.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE "hr_owner_alerts" ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "rls_hr_owner_alerts_company" ON "hr_owner_alerts";
  EXECUTE format('CREATE POLICY rls_hr_owner_alerts_company ON hr_owner_alerts USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE "hr_owner_alerts" FORCE ROW LEVEL SECURITY;
END $$;
