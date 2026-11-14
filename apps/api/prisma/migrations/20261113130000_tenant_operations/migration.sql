CREATE TABLE tenant_operations (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 operation_key text NOT NULL, category text NOT NULL, job_type text NOT NULL, queue_name text, job_id text,
 correlation_id uuid NOT NULL, attempt_id uuid,
 status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','RUNNING','COMPLETED','RETRYING','FAILED','CANCELLED','STALE')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 queued_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, started_at timestamptz, finished_at timestamptz, heartbeat_at timestamptz,
 duration_ms integer CHECK(duration_ms>=0), updated_at timestamptz NOT NULL,
 CONSTRAINT tenant_operations_company_id_operation_key_key UNIQUE(company_id,operation_key)
);
CREATE INDEX tenant_operations_company_id_category_status_updated_at_idx ON tenant_operations(company_id,category,status,updated_at);
CREATE INDEX tenant_operations_company_id_correlation_id_idx ON tenant_operations(company_id,correlation_id);
CREATE INDEX tenant_operations_status_heartbeat_at_idx ON tenant_operations(status,heartbeat_at);
ALTER TABLE tenant_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_operations USING (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
) WITH CHECK (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
);
