CREATE TABLE tenant_usage_snapshots (
 company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 payload jsonb, dirty boolean NOT NULL DEFAULT true, generation integer NOT NULL DEFAULT 0 CHECK(generation>=0),
 scanned_at timestamptz, claim_id uuid, lease_expires_at timestamptz,
 failure_count integer NOT NULL DEFAULT 0 CHECK(failure_count>=0), last_error_code text, updated_at timestamptz NOT NULL
);
CREATE INDEX tenant_usage_snapshots_dirty_lease_expires_at_scanned_at_idx ON tenant_usage_snapshots(dirty,lease_expires_at,scanned_at);
ALTER TABLE tenant_usage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_usage_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_usage_snapshots USING (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
) WITH CHECK (
 current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid
);
