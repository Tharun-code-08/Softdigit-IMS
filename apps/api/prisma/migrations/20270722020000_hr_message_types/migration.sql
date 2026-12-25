-- HR: two more kinds of notification, for who works here and for what waits in Approvals, and one more kind of notice to the
-- Owner. Alone in its migration, because a new enum value cannot be used in the transaction that adds it.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay; older code never writes them. But it cannot read a row
-- that has one, so right after the older code is back, run
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM "notifications" WHERE "type" IN ('HR_STAFF_CHANGED', 'HR_WAITING');
--   DELETE FROM "hr_owner_alerts" WHERE "kind" = 'STAFF';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'HR_STAFF_CHANGED';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'HR_WAITING';
ALTER TYPE "HrOwnerAlertKind" ADD VALUE IF NOT EXISTS 'STAFF';
