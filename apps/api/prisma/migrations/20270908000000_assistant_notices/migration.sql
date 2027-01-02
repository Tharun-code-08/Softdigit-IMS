-- Ask AI: two more kinds of notification, for a paper that was read and for a draft that still waits, and the switch for
-- their pushes, which is on for everybody.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay; older code never writes them. But it cannot read a row
-- that has one, so right after the older code is back, run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM "notifications" WHERE "type" IN ('ASSISTANT_PAPER_READ', 'ASSISTANT_DRAFT_WAITING');
-- The column can stay: older code does not know it, and new rows get its default.
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'ASSISTANT_PAPER_READ';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'ASSISTANT_DRAFT_WAITING';

ALTER TABLE "notification_preferences" ADD COLUMN "assistant_notices" BOOLEAN NOT NULL DEFAULT true;
