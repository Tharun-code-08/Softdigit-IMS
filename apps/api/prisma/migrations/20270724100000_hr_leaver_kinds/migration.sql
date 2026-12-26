-- HR: unused leave, notice pay and gratuity on a payslip, and what is typed for them. Alone in its migration, because a new enum value
-- cannot be used in the transaction that adds it. Idempotent.
--
-- Rollback: Postgres cannot drop an enum value, so the values stay. But the server before this one cannot read a row that has one. Never
-- go below this server once a leaver or an extra run is past the draft: the older one does not know who is in it, and would pay the month
-- again. Drafts of both types: delete them on this server first, what was typed for them goes along.
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'LEAVE_PAID_OUT';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'NOTICE_PAY';
ALTER TYPE "PayslipLineKind" ADD VALUE IF NOT EXISTS 'GRATUITY';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'LEAVE_DAYS';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'DAYS_WORKED';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'PAY_BEFORE';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'EARLIER_DAYS';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'EARLIER_PAY';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'NOTICE_PAY';
ALTER TYPE "HrPayInputKind" ADD VALUE IF NOT EXISTS 'GRATUITY';
