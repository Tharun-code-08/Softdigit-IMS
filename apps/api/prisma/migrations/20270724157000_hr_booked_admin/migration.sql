-- HR: the admin charge for PF that stands in the entry of a run. pf_admin can still rise after the approval, and the entry stays as it was
-- made, so the difference is booked when the dues of the month are paid. Writes no rows. Idempotent.
-- Rollback: see 20270724150000_hr_run_books.

ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "booked_pf_admin" DECIMAL(14,2);
ALTER TABLE "payroll_runs" DROP CONSTRAINT IF EXISTS "payroll_runs_booked_admin_check";
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_booked_admin_check" CHECK (("booked_on" IS NULL) = ("booked_pf_admin" IS NULL));
