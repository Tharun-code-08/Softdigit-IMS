-- #195: scheduled syncs to integration connections.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SYNC_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SYNC_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'SYNC_DELETED';

CREATE TABLE "integration_syncs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "entity" TEXT NOT NULL DEFAULT 'invoice',
  "path" TEXT,
  "body" JSONB,
  "interval_minutes" INTEGER NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "cursor_at" TIMESTAMPTZ(6),
  "cursor_id" UUID,
  "next_run_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_run_at" TIMESTAMPTZ(6),
  "last_queued" INTEGER,
  "last_detail" TEXT,
  "created_by" UUID,
  "updated_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "integration_syncs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_syncs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "integration_syncs_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "integration_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "integration_syncs_company_id_name_key" ON "integration_syncs"("company_id", "name");
CREATE INDEX "integration_syncs_enabled_next_run_at_idx" ON "integration_syncs"("enabled", "next_run_at");

-- Tenant data: same fail-closed policy as the other company tables (#238).
ALTER TABLE "integration_syncs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_integration_syncs_company ON "integration_syncs"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "integration_syncs" FORCE ROW LEVEL SECURITY;
