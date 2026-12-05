-- Control Center release 7: system operations.
--
-- platform_health_checks: one row per component per scheduled health check (every 5 minutes),
-- kept 14 days, so a short incident can be looked at afterwards. No tenant data.
-- platform_ops_alerts: alerts raised only when a problem lasts, one open alert per key, with
-- acknowledgement. No tenant data beyond an optional company reference.
-- Both are platform data: forced RLS with policies for system access only, like platform_audit_log.
--
-- Rollback: DROP TABLE "platform_ops_alerts"; DROP TABLE "platform_health_checks"; DROP INDEX "platform_audit_log_request_id_idx";
-- Nothing else depends on them, and the previous build does not read them.

CREATE TABLE "platform_health_checks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "component" VARCHAR(40) NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "duration_ms" INTEGER,
  "detail" VARCHAR(300),
  CONSTRAINT "platform_health_checks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_health_checks_component_checked_at_idx" ON "platform_health_checks" ("component", "checked_at");
CREATE INDEX "platform_health_checks_checked_at_idx" ON "platform_health_checks" ("checked_at");

CREATE TABLE "platform_ops_alerts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "key" VARCHAR(120) NOT NULL,
  "rule" VARCHAR(40) NOT NULL,
  "subject" VARCHAR(80),
  "severity" VARCHAR(20) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  "title" VARCHAR(200) NOT NULL,
  "observed" VARCHAR(200) NOT NULL,
  "action_url" VARCHAR(200),
  "occurrences" INTEGER NOT NULL DEFAULT 1,
  "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "acknowledged_at" TIMESTAMPTZ(6),
  "acknowledged_by_id" UUID,
  "acknowledge_note" VARCHAR(500),
  "resolved_at" TIMESTAMPTZ(6),
  CONSTRAINT "platform_ops_alerts_pkey" PRIMARY KEY ("id")
);
-- One alert per key until it resolves: a lasting problem updates its alert instead of adding more.
CREATE UNIQUE INDEX "platform_ops_alerts_key_live_key" ON "platform_ops_alerts" ("key") WHERE "status" <> 'RESOLVED';
CREATE INDEX "platform_ops_alerts_status_last_seen_at_idx" ON "platform_ops_alerts" ("status", "last_seen_at");
CREATE INDEX "platform_ops_alerts_key_resolved_at_idx" ON "platform_ops_alerts" ("key", "resolved_at");

ALTER TABLE "platform_health_checks" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_health_checks_system ON "platform_health_checks" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_health_checks" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_ops_alerts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_ops_alerts_system ON "platform_ops_alerts" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_ops_alerts" FORCE ROW LEVEL SECURITY;

-- Look-up by request ID (System Operations "trace"). Rollback: DROP INDEX "platform_audit_log_request_id_idx";
CREATE INDEX "platform_audit_log_request_id_idx" ON "platform_audit_log" ("request_id");
