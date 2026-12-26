-- HR: the Owner who said yes to a pay line, empty when nobody had to. Alone, as each of the next two: a migration that holds two
-- tables of the pay can wait for somebody who reads both in another order, and they for it. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it:
--   ALTER TABLE employee_salary_structure_lines DROP COLUMN confirmed_by_id;

ALTER TABLE "employee_salary_structure_lines" ADD COLUMN IF NOT EXISTS "confirmed_by_id" UUID;
