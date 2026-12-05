-- Control Center release 9 follow-up: a notification when a person from SoftDigit replies in support chat.
-- The notification carries a fixed phrase and a link to /support, never the reply text.
-- Rollback: Postgres cannot drop an enum value. Delete the rows first
--   DELETE FROM "notifications" WHERE "type" = 'SUPPORT_REPLY';
-- and leave the value in place; older code never writes it.
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'SUPPORT_REPLY';
