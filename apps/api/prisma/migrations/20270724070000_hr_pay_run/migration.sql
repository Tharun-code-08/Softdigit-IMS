-- HR: what is printed on a payslip of the new payroll, as it was when its run was sent for review, and the last day for the pay in
-- Tamil Nadu. Empty on every payslip that is there. Idempotent.
--
-- Rollback: the server before this one runs on this schema, but it can neither approve a run of the new payroll nor send it back.
-- Before going back, send every such run back to draft, the newest first, and give the setting PAYROLL_APPROVAL another value than
-- HR. Lines of the setting PAY_DAY can stay, and so can the row of the law. The column printed stays too: 20270728300000_hr_payslip_versions
-- needs it as well, and its note says when it can go.

SELECT set_config('app.hr_law_migration', 'true', false);
-- Its first day is not known. 1900-01-01: for every day that can come up here.
INSERT INTO "hr_law_values" ("state", "key", "valid_from", "value", "source", "checked_on") VALUES
  ('TN', 'PAY_DAY', '1900-01-01', '{"latest": 5}', 'Tamil Nadu Shops and Establishments Act 1947, s. 32(1)', '2026-12-23')
ON CONFLICT ("state", "key", "valid_from") DO NOTHING;
SELECT set_config('app.hr_law_migration', '', false);

-- Last, so that whoever uses the payslips waits as short as possible.
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "printed" JSONB;
