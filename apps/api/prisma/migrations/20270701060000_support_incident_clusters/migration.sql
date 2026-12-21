-- Support incident clusters. Additive only: one new enum, one new table, and a nullable column with an index on
-- support_escalations.
--
-- support_incidents: what the detection sweep found — several conversations, across companies, reporting the same
-- problem. Fully automatic; converting a cluster into a platform incident stays on the ops side (platform_incident_id).
-- support_escalations.incident_id: the ticket's membership in the pattern.

-- CreateEnum
CREATE TYPE "SupportIncidentStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateTable
CREATE TABLE "support_incidents" (
    "id" UUID NOT NULL,
    "signature" VARCHAR(200) NOT NULL,
    "category" VARCHAR(40),
    "companies" INTEGER NOT NULL DEFAULT 1,
    "ticket_count" INTEGER NOT NULL DEFAULT 1,
    "status" "SupportIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "platform_incident_id" UUID,
    "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_incidents_pkey" PRIMARY KEY ("id")
);

-- The customer's ticket says which pattern it belongs to; added before the index and foreign key below.
ALTER TABLE "support_escalations" ADD COLUMN "incident_id" UUID;

-- CreateIndex
CREATE INDEX "support_incidents_status_last_seen_at_idx" ON "support_incidents"("status", "last_seen_at");

-- CreateIndex
CREATE INDEX "support_incidents_platform_incident_id_idx" ON "support_incidents"("platform_incident_id");

-- CreateIndex
CREATE INDEX "support_escalations_incident_id_idx" ON "support_escalations"("incident_id");

-- The signature names the problem the way the customers' own tickets did; the same visibility as the tickets.
ALTER TABLE "support_incidents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_support_incidents_system ON "support_incidents"
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "support_incidents" FORCE ROW LEVEL SECURITY;

-- AddForeignKey
ALTER TABLE "support_incidents" ADD CONSTRAINT "support_incidents_platform_incident_id_fkey" FOREIGN KEY ("platform_incident_id") REFERENCES "platform_incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_escalations" ADD CONSTRAINT "support_escalations_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "support_incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rollback: ALTER TABLE support_escalations DROP COLUMN incident_id; DROP TABLE support_incidents; DROP TYPE
-- "SupportIncidentStatus". The bot answers without incident awareness, exactly as before.
