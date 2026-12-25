-- HR: a pay line says whether its number is an amount or a percentage, and why the pay changed. Lines that are there are amounts.
-- Alone, and not with the pay parts before it: see 20270724010000_hr_salary. This one locks the lines and nothing else.
-- Writes no rows. Idempotent.
--
-- Rollback: once a percentage line exists, no server goes back below this one: an older one would pay 40% as 40 rupees. Before
-- that the older server runs on this schema. To undo the schema as well, before that of 20270724010000_hr_salary:
--   ALTER TABLE employee_salary_structure_lines DROP COLUMN unit, DROP COLUMN reason;

-- A line says itself what its number is, so amounts go on when their part becomes a percentage.
ALTER TABLE "employee_salary_structure_lines" ADD COLUMN IF NOT EXISTS "unit" "PayLineUnit" NOT NULL DEFAULT 'AMOUNT';
ALTER TABLE "employee_salary_structure_lines" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(500);
ALTER TABLE "employee_salary_structure_lines" DROP CONSTRAINT IF EXISTS "employee_salary_structure_lines_unit_check";
ALTER TABLE "employee_salary_structure_lines" ADD CONSTRAINT "employee_salary_structure_lines_unit_check" CHECK ("unit" = 'AMOUNT' OR ("amount" > 0 AND "amount" <= 1000));
