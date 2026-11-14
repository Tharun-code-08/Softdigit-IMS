-- Additive E20 accounting foundations. No business tables are modified.
CREATE TABLE tenant_usage_events (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 event_key text NOT NULL, category text NOT NULL, metric text NOT NULL,
 quantity bigint NOT NULL DEFAULT 1 CHECK (quantity >= 0), duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
 dimensions jsonb NOT NULL, correlation_id uuid, actor_id uuid,
 occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at timestamptz,
 CONSTRAINT tenant_usage_events_company_id_event_key_key UNIQUE(company_id,event_key)
);
CREATE INDEX tenant_usage_events_processed_at_occurred_at_idx ON tenant_usage_events(processed_at,occurred_at);
CREATE INDEX tenant_usage_events_company_id_occurred_at_idx ON tenant_usage_events(company_id,occurred_at);
CREATE INDEX tenant_usage_events_company_id_processed_at_occurred_at_idx ON tenant_usage_events(company_id,processed_at,occurred_at);
CREATE TABLE tenant_usage_aggregates (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 bucket timestamptz NOT NULL, category text NOT NULL, metric text NOT NULL, dimension_key text NOT NULL, dimensions jsonb NOT NULL,
 quantity bigint NOT NULL DEFAULT 0, events integer NOT NULL DEFAULT 0, duration_ms bigint NOT NULL DEFAULT 0,
 CONSTRAINT tenant_usage_aggregates_dimension_key UNIQUE(company_id,bucket,category,metric,dimension_key)
);
CREATE INDEX tenant_usage_aggregates_company_id_bucket_idx ON tenant_usage_aggregates(company_id,bucket);
CREATE INDEX tenant_usage_aggregates_bucket_category_metric_idx ON tenant_usage_aggregates(bucket,category,metric);
CREATE TABLE tenant_quota_budgets (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 resource text NOT NULL, period_start timestamptz NOT NULL, committed bigint NOT NULL DEFAULT 0 CHECK(committed >= 0), reserved bigint NOT NULL DEFAULT 0 CHECK(reserved >= 0),
 CONSTRAINT tenant_quota_budgets_company_id_resource_period_start_key UNIQUE(company_id,resource,period_start)
);
CREATE TABLE tenant_quota_reservations (
 id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 budget_id uuid NOT NULL REFERENCES tenant_quota_budgets(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 operation_key text NOT NULL, resource text NOT NULL, actor_id uuid, policy jsonb NOT NULL, quantity bigint NOT NULL CHECK(quantity > 0),
 status text NOT NULL DEFAULT 'HELD' CHECK(status IN ('HELD','COMMITTED','RELEASED','EXPIRED')),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT tenant_quota_reservations_company_id_resource_operation_key_key UNIQUE(company_id,resource,operation_key)
);
CREATE INDEX tenant_quota_reservations_status_expires_at_idx ON tenant_quota_reservations(status,expires_at);
DO $$
DECLARE t text; cond text;
BEGIN
 FOREACH t IN ARRAY ARRAY['tenant_usage_events','tenant_usage_aggregates','tenant_quota_budgets','tenant_quota_reservations'] LOOP
  cond := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant_isolation ON %I USING %s WITH CHECK %s',t,cond,cond);
 END LOOP;
END $$;
