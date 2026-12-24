-- HR role: two marks on a person's place in a company. is_hr: works for HR, beside the role. sees_pay: the Owner's yes
-- or no to seeing salaries; empty means what the role says. Nothing reads them for rights yet. Idempotent.
--
-- Rollback: ALTER TABLE company_memberships DROP COLUMN is_hr, DROP COLUMN sees_pay;

ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "is_hr" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "sees_pay" BOOLEAN;
