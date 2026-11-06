-- Purpose is immutable request context and must be separately visible to the approver.
ALTER TABLE "support_sessions" ADD COLUMN "purpose" TEXT;
UPDATE "support_sessions" SET "purpose" = 'Diagnostic support' WHERE "purpose" IS NULL;
ALTER TABLE "support_sessions" ALTER COLUMN "purpose" SET NOT NULL;
