-- CRM step 3 (#1093): the AI in a chat. New columns only, on tables that have row-level security already.
-- Rollback: drop the columns, the index and the type "CrmAiState".

CREATE TYPE "CrmAiState" AS ENUM ('ON', 'OFF', 'HANDED');

ALTER TABLE "crm_periods" ADD COLUMN "ai_state" "CrmAiState",
ADD COLUMN "ai_since" TIMESTAMPTZ(6),
ADD COLUMN "ai_note" TEXT,
ADD COLUMN "ai_due_at" TIMESTAMPTZ(6),
ADD COLUMN "ai_asked" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "ai_filled" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "crm_messages" ADD COLUMN "by_ai" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "crm_periods_ai_due_at_idx" ON "crm_periods"("ai_due_at");
