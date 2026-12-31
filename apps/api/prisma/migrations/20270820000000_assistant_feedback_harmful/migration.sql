-- A reply can also be reported as harmful or offensive. One enum value.
-- Rollback: the value can stay in the type, but not in a row: an older build's Prisma client fails on a value it does
-- not know. Before starting an older build, run this in one transaction (the table has forced row-level security):
--   BEGIN;
--   SET LOCAL app.allow_unscoped_access = 'true';
--   UPDATE assistant_feedback SET reason = 'OTHER' WHERE reason = 'HARMFUL';
--   COMMIT;

-- AlterEnum
ALTER TYPE "AssistantFeedbackReason" ADD VALUE 'HARMFUL';
