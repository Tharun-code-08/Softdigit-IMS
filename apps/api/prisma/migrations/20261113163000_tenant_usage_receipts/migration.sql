-- Compact, permanent accounting receipts preserve retry idempotency after raw
-- payload retention. They retain no actor, correlation, route or business data.
CREATE TABLE tenant_usage_receipts (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 event_key text NOT NULL, fingerprint text NOT NULL, occurred_at timestamptz NOT NULL,
 archived_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(company_id,event_key)
);
ALTER TABLE tenant_usage_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_usage_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_usage_receipts
 USING (current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid)
 WITH CHECK (current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid);
