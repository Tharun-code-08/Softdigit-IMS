-- PR9.2 port (delivery outcome machine + reconciliation):
--   SENDING persisted before the request leaves the process; ambiguous
--   outcomes land in DELIVERY_UNKNOWN and are resolved only through
--   evidence-based operator reconciliation (AuditLog RECONCILE_DELIVERY).
-- Postgres >= 12 permits ADD VALUE inside a transaction when the new value
-- is not used in that same transaction.

ALTER TYPE "ChatMessageStatus" ADD VALUE IF NOT EXISTS 'SENDING';
ALTER TYPE "ChatMessageStatus" ADD VALUE IF NOT EXISTS 'DELIVERY_UNKNOWN';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'RECONCILE_DELIVERY';

ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "processing_lease_at" TIMESTAMPTZ(6);
CREATE INDEX IF NOT EXISTS "messages_recovery_idx" ON "messages" ("status", "processing_lease_at");
