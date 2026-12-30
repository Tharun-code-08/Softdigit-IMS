-- CRM step 1 (#1091): new values for notices about leads. In their own migration, because a value cannot be used in
-- the transaction that adds it. Rollback: none needed; unused values do no harm.
ALTER TYPE "NotificationModule" ADD VALUE IF NOT EXISTS 'CRM';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'LEAD_ASSIGNED';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'LEAD_FOLLOW_UP_DUE';
