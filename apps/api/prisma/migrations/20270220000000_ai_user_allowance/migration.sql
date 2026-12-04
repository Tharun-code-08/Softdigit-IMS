-- Assistant v2, phase 2: cost per provider call and a monthly AI allowance per person.
-- Additive only: old code ignores the new columns and table. Old usage rows keep user_id NULL (never assigned to
-- anyone after the fact) and cost_micros 0 (the company budget re-prices them from token counts, as before).

-- AlterTable
ALTER TABLE "ai_usage_logs" ADD COLUMN     "attempt" SMALLINT NOT NULL DEFAULT 1,
ADD COLUMN     "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cache_write_1h_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cache_write_5m_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cost_micros" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "estimated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pricing_version" VARCHAR(16),
ADD COLUMN     "provider" VARCHAR(32),
ADD COLUMN     "round" SMALLINT NOT NULL DEFAULT 0,
ADD COLUMN     "turn_id" UUID,
ADD COLUMN     "user_id" UUID;

-- CreateTable
CREATE TABLE "ai_usage_reservations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "turn_id" UUID NOT NULL,
    "reserved_micros" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "ai_usage_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_usage_reservations_user_id_settled_at_expires_at_idx" ON "ai_usage_reservations"("user_id", "settled_at", "expires_at");

-- CreateIndex
CREATE INDEX "ai_usage_reservations_turn_id_idx" ON "ai_usage_reservations"("turn_id");

-- CreateIndex
CREATE INDEX "ai_usage_logs_user_id_created_at_idx" ON "ai_usage_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_usage_logs_turn_id_idx" ON "ai_usage_logs"("turn_id");

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_reservations" ADD CONSTRAINT "ai_usage_reservations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Reservations follow their user, like the other user-owned tables (20261112180000_rls_user_owned_tables): a row is
-- visible or writable only when its user is (inside the user's company), or with explicit unscoped (system) access.
-- The allowance spans a person's companies, so the service reads and writes these with system access.
ALTER TABLE "ai_usage_reservations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_ai_usage_reservations_company ON "ai_usage_reservations"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM users u WHERE u.id = ai_usage_reservations.user_id))
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM users u WHERE u.id = ai_usage_reservations.user_id));
ALTER TABLE "ai_usage_reservations" FORCE ROW LEVEL SECURITY;
