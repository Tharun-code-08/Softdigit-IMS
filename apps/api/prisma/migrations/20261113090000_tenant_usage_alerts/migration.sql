CREATE TABLE tenant_usage_alerts (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 fingerprint text NOT NULL, resource text NOT NULL, threshold integer NOT NULL CHECK(threshold BETWEEN 1 AND 100),
 observed bigint NOT NULL CHECK(observed >= 0), quota_limit bigint NOT NULL CHECK(quota_limit >= 0),
 period_start timestamptz NOT NULL, status text NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
 acknowledged_by uuid, acknowledged_at timestamptz, resolved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamptz NOT NULL,
 CONSTRAINT tenant_usage_alerts_company_id_fingerprint_key UNIQUE(company_id,fingerprint)
);
CREATE INDEX tenant_usage_alerts_company_id_created_at_id_idx ON tenant_usage_alerts(company_id,created_at,id);
ALTER TABLE tenant_usage_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_usage_alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_usage_alerts USING (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
) WITH CHECK (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
);
