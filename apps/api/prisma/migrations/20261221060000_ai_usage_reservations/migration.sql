-- PR-2 (metering & quota correctness): atomic per-turn usage reservations
-- keyed by turn id, plus per-tenant quota timezone.

-- Usage logs gain a lifecycle so quota checks count in-flight turns.
CREATE TYPE "AiUsageStatus" AS ENUM ('PENDING', 'FULFILLED', 'FAILED', 'EXPIRED', 'COMPLETED');

ALTER TABLE "ai_usage_logs"
  ADD COLUMN "status"      "AiUsageStatus" NOT NULL DEFAULT 'COMPLETED',
  ADD COLUMN "turn_id"     UUID,
  ADD COLUMN "expires_at"  TIMESTAMPTZ(6);

CREATE UNIQUE INDEX "ai_usage_logs_turn_id_key" ON "ai_usage_logs"("turn_id");
CREATE INDEX "ai_usage_logs_status_expires_at_idx" ON "ai_usage_logs"("status","expires_at");

-- Per-tenant timezone for day/month quota boundaries (null = platform default).
ALTER TABLE "ai_settings" ADD COLUMN "timezone" TEXT;
