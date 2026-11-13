-- Durable dimension-free day/month totals. Hourly endpoint dimensions remain separate.
CREATE TABLE tenant_usage_rollups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 granularity text NOT NULL CHECK(granularity IN ('day','month')), bucket timestamptz NOT NULL,
 category text NOT NULL, metric text NOT NULL, quantity bigint NOT NULL DEFAULT 0,
 events bigint NOT NULL DEFAULT 0, duration_ms bigint NOT NULL DEFAULT 0,
 UNIQUE(company_id,granularity,bucket,category,metric)
);
CREATE INDEX tenant_usage_rollups_company_id_granularity_bucket_idx ON tenant_usage_rollups(company_id,granularity,bucket);
-- Take one snapshot of already processed hourly aggregates before new workers start.
INSERT INTO tenant_usage_rollups(company_id,granularity,bucket,category,metric,quantity,events,duration_ms)
 SELECT a.company_id,g.unit,date_trunc(g.unit,a.bucket,'UTC'),a.category,a.metric,SUM(a.quantity),SUM(a.events),SUM(a.duration_ms)
 FROM tenant_usage_aggregates a CROSS JOIN (VALUES ('day'),('month')) g(unit)
 GROUP BY a.company_id,g.unit,date_trunc(g.unit,a.bucket,'UTC'),a.category,a.metric;
ALTER TABLE tenant_usage_rollups ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_usage_rollups FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_usage_rollups
 USING (current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid)
 WITH CHECK (current_setting('app.allow_unscoped_access',true)='true' OR company_id=NULLIF(current_setting('app.current_company_id',true),'')::uuid);
