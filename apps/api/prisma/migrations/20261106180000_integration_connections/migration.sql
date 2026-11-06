-- E17 (#195): tenant integration connections (no credentials; secrets by reference).
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'CONNECTION_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'CONNECTION_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'CONNECTION_DELETED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'CONNECTION_TESTED';

CREATE TABLE "integration_connections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'REST',
  "base_url" TEXT NOT NULL,
  "test_path" TEXT,
  "headers" JSONB NOT NULL DEFAULT '{}',
  "last_tested_at" TIMESTAMPTZ(6),
  "last_test_ok" BOOLEAN,
  "last_test_detail" TEXT,
  "created_by" UUID,
  "updated_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "integration_connections_company_id_name_key" ON "integration_connections"("company_id", "name");

ALTER TABLE "integration_connections" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_integration_connections_company ON "integration_connections"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "integration_connections" FORCE ROW LEVEL SECURITY;
