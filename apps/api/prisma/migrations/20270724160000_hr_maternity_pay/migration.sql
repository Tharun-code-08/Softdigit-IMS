-- HR: who pays while somebody is on maternity leave: the company, or ESI. Payroll with the days from attendance asks for it. Empty: nobody
-- has said it. maternity_said_on: the day of the answer, because it does not hold for ever. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema, and never makes a run with days from attendance. To undo the schema:
--   ALTER TABLE hr_person_statutory DROP COLUMN maternity_paid_by, DROP COLUMN maternity_said_on;

ALTER TABLE "hr_person_statutory" ADD COLUMN IF NOT EXISTS "maternity_paid_by" VARCHAR(10), ADD COLUMN IF NOT EXISTS "maternity_said_on" DATE;
ALTER TABLE "hr_person_statutory" DROP CONSTRAINT IF EXISTS "hr_person_statutory_maternity_check";
-- Each side is never NULL, because a check that gives NULL lets the row in.
ALTER TABLE "hr_person_statutory" ADD CONSTRAINT "hr_person_statutory_maternity_check"
  CHECK (("maternity_paid_by" IS NULL) = ("maternity_said_on" IS NULL) AND COALESCE("maternity_paid_by", 'ESI') IN ('COMPANY', 'ESI'));
