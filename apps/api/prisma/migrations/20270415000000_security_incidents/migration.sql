-- Control Center release 8: security events and incident management.
--
-- platform_security_events: events the product did not otherwise record (denied platform-admin requests,
--   sign-ins for unknown addresses, lockouts, session revocations, refresh-token reuse). No email addresses,
--   passwords or tokens. Kept 90 days by the scheduled check. Insert, read and delete (retention) only.
-- platform_incidents and their timeline (events), customer updates, review and corrective actions;
-- platform_maintenance_windows. The timeline and customer updates are append-only: no UPDATE or DELETE policy.
-- All are platform data: forced RLS with policies for system access only, like platform_audit_log.
--
-- Rollback (nothing else depends on these tables, and the previous build does not read them):
--   DROP TABLE "platform_incident_actions", "platform_incident_reviews", "platform_incident_updates",
--     "platform_incident_events", "platform_incidents", "platform_maintenance_windows", "platform_security_events";
-- CreateTable
CREATE TABLE "platform_security_events" (
    "id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" VARCHAR(40) NOT NULL,
    "user_id" UUID,
    "company_id" UUID,
    "ip_address" VARCHAR(64),
    "path" VARCHAR(200),
    "detail" VARCHAR(200),
    "request_id" VARCHAR(100),

    CONSTRAINT "platform_security_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_incidents" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "severity" VARCHAR(10) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'INVESTIGATING',
    "services" VARCHAR(40)[],
    "scope" VARCHAR(10) NOT NULL DEFAULT 'ALL',
    "company_ids" UUID[],
    "owner_id" UUID,
    "responder_ids" UUID[],
    "impact_summary" VARCHAR(1000),
    "alert_ids" UUID[],
    "conversation_ids" UUID[],
    "diagnostic_ids" VARCHAR(100)[],
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "detected_at" TIMESTAMPTZ(6) NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "created_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_incident_events" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "author_id" UUID NOT NULL,
    "body" VARCHAR(4000),
    "data" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_incident_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_incident_updates" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "published_by_id" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_incident_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_incident_reviews" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "summary" VARCHAR(4000) NOT NULL,
    "root_cause" VARCHAR(4000) NOT NULL,
    "contributing_factors" VARCHAR(4000) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_incident_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_incident_actions" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "owner_id" UUID NOT NULL,
    "due_on" DATE NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "done_at" TIMESTAMPTZ(6),
    "done_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_incident_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_maintenance_windows" (
    "id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "services" VARCHAR(40)[],
    "scope" VARCHAR(10) NOT NULL DEFAULT 'ALL',
    "company_ids" UUID[],
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_maintenance_windows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_security_events_kind_occurred_at_idx" ON "platform_security_events"("kind", "occurred_at");

-- CreateIndex
CREATE INDEX "platform_security_events_occurred_at_idx" ON "platform_security_events"("occurred_at");

-- CreateIndex
CREATE INDEX "platform_security_events_user_id_occurred_at_idx" ON "platform_security_events"("user_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "platform_incidents_number_key" ON "platform_incidents"("number");

-- CreateIndex
CREATE INDEX "platform_incidents_status_started_at_idx" ON "platform_incidents"("status", "started_at");

-- CreateIndex
CREATE INDEX "platform_incidents_started_at_idx" ON "platform_incidents"("started_at");

-- CreateIndex
CREATE INDEX "platform_incident_events_incident_id_created_at_idx" ON "platform_incident_events"("incident_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_incident_updates_incident_id_published_at_idx" ON "platform_incident_updates"("incident_id", "published_at");

-- CreateIndex
CREATE UNIQUE INDEX "platform_incident_reviews_incident_id_key" ON "platform_incident_reviews"("incident_id");

-- CreateIndex
CREATE INDEX "platform_incident_actions_status_due_on_idx" ON "platform_incident_actions"("status", "due_on");

-- CreateIndex
CREATE INDEX "platform_incident_actions_incident_id_idx" ON "platform_incident_actions"("incident_id");

-- CreateIndex
CREATE INDEX "platform_maintenance_windows_starts_at_ends_at_idx" ON "platform_maintenance_windows"("starts_at", "ends_at");

-- AddForeignKey
ALTER TABLE "platform_incident_events" ADD CONSTRAINT "platform_incident_events_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "platform_incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_incident_updates" ADD CONSTRAINT "platform_incident_updates_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "platform_incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_incident_reviews" ADD CONSTRAINT "platform_incident_reviews_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "platform_incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_incident_actions" ADD CONSTRAINT "platform_incident_actions_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "platform_incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row-level security: system access only.
ALTER TABLE "platform_security_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_security_events_select ON "platform_security_events" FOR SELECT USING (current_setting('app.allow_unscoped_access', true) = 'true');
CREATE POLICY rls_platform_security_events_insert ON "platform_security_events" FOR INSERT WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
CREATE POLICY rls_platform_security_events_delete ON "platform_security_events" FOR DELETE USING (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_security_events" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_incident_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_incident_events_select ON "platform_incident_events" FOR SELECT USING (current_setting('app.allow_unscoped_access', true) = 'true');
CREATE POLICY rls_platform_incident_events_insert ON "platform_incident_events" FOR INSERT WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_incident_events" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_incident_updates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_incident_updates_select ON "platform_incident_updates" FOR SELECT USING (current_setting('app.allow_unscoped_access', true) = 'true');
CREATE POLICY rls_platform_incident_updates_insert ON "platform_incident_updates" FOR INSERT WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_incident_updates" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_incidents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_incidents_system ON "platform_incidents" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_incidents" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_incident_reviews" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_incident_reviews_system ON "platform_incident_reviews" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_incident_reviews" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_incident_actions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_incident_actions_system ON "platform_incident_actions" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_incident_actions" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_maintenance_windows" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_maintenance_windows_system ON "platform_maintenance_windows" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_maintenance_windows" FORCE ROW LEVEL SECURITY;
