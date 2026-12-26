-- HR: on how many days the person of a payslip belonged to which shop, as [{ "shopId": "...", "days": 13 }]. Kept from the review on, so
-- that a payment clears what the approval owed at each shop. Empty in a draft and in a run of the payroll of before. Writes no rows.
-- Idempotent. Rollback: see 20270724150000_hr_run_books.

ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "shop_days" JSONB;
