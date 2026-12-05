-- Release 6 (AI Command Center).

-- 1. WhatsApp assistant turns get their own purpose. Until now they were recorded as ASSISTANT, so cost by purpose
--    could not tell the in-app assistant from WhatsApp. Existing rows are not changed: history before this release
--    shows WhatsApp inside ASSISTANT. Tenant limits and personal allowances count both purposes.
ALTER TYPE "AiUsagePurpose" ADD VALUE IF NOT EXISTS 'WHATSAPP';

-- 2. Mark the turns that failed, so error rates come from one explicit flag instead of being guessed from token counts.
--    Existing rows stay false: history before this release has no error rate.
ALTER TABLE "ai_usage_logs" ADD COLUMN "failed" BOOLEAN NOT NULL DEFAULT false;

-- Rollback, after deploying the previous build:
--   UPDATE "ai_usage_logs" SET "purpose" = 'ASSISTANT' WHERE "purpose" = 'WHATSAPP';
--   ALTER TABLE "ai_usage_logs" DROP COLUMN "failed";
--   The enum value can stay (Postgres cannot drop one value without recreating the type); the previous build never
--   writes it. The UPDATE is needed because the previous build's Prisma client cannot read a value it does not know.
