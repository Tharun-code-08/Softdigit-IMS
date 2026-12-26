-- HR: the accounts in the books that HR has chosen for the kinds of lines, as { "PF": "<account id>" }. A kind that is not there has its
-- start account. Writes no rows. Idempotent. Rollback: see 20270724150000_hr_run_books.

ALTER TABLE "hr_payroll" ADD COLUMN IF NOT EXISTS "line_accounts" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "hr_payroll" DROP CONSTRAINT IF EXISTS "hr_payroll_line_accounts_check";
ALTER TABLE "hr_payroll" ADD CONSTRAINT "hr_payroll_line_accounts_check" CHECK (jsonb_typeof("line_accounts") = 'object');
