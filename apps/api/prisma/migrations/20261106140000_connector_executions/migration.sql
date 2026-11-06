-- E12 (#190): audit trail and dedup ledger for connector actions run by workflows.
CREATE TYPE "ConnectorExecutionStatus" AS ENUM ('RETRYING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'NOT_ENTITLED');

CREATE TABLE "connector_executions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "event_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "correlation_id" UUID NOT NULL,
  "workflow_key" TEXT NOT NULL,
  "workflow_version" INTEGER NOT NULL,
  "thread_id" UUID,
  "node_key" TEXT NOT NULL,
  "action_type" TEXT NOT NULL,
  "status" "ConnectorExecutionStatus" NOT NULL DEFAULT 'RETRYING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "detail" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "connector_executions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connector_executions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "connector_executions_event_id_key" ON "connector_executions"("event_id");
CREATE INDEX "connector_executions_company_id_created_at_idx" ON "connector_executions"("company_id", "created_at");
CREATE INDEX "connector_executions_correlation_id_idx" ON "connector_executions"("correlation_id");

-- Tenant data: same fail-closed policy as the other company tables (#238).
ALTER TABLE "connector_executions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_connector_executions_company ON "connector_executions"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "connector_executions" FORCE ROW LEVEL SECURITY;
