-- PR-8 (production readiness): durable inbound lifecycle + explicit delivery
-- ambiguity + processing leases.
--
-- Message lifecycle (inbound):  RECEIVED -> PROCESSING -> PROCESSED
--   PROCESSING rows hold a lease; rows whose lease expired are recovered by
--   the inbound sweeper (idempotent — approvals are guarded by atomic task
--   transitions, and an existing outbound reply marks the row PROCESSED).
-- Message lifecycle (outbound): QUEUED -> SENT/FAILED, and on a send whose
--   outcome is unknown (timeout after dispatch / network error):
--   DELIVERY_UNKNOWN — never auto-resent, reconciled explicitly via the
--   ops endpoint.
--
-- Postgres >= 12 permits ADD VALUE inside a transaction when the new value is
-- not used in that same transaction.

ALTER TYPE "ChatMessageStatus" ADD VALUE IF NOT EXISTS 'PROCESSING';
ALTER TYPE "ChatMessageStatus" ADD VALUE IF NOT EXISTS 'PROCESSED';
ALTER TYPE "ChatMessageStatus" ADD VALUE IF NOT EXISTS 'DELIVERY_UNKNOWN';

ALTER TABLE "messages" ADD COLUMN "processing_lease_at" TIMESTAMPTZ(6);
CREATE INDEX "messages_recovery_idx" ON "messages" ("status", "processing_lease_at");
