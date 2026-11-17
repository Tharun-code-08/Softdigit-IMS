-- B1.4: a monthly reminder to lock last month's accounting periods. Additive only.
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'PERIOD_LOCK_REMINDER';
