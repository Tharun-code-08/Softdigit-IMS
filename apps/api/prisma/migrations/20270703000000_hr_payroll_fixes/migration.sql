-- HR and payroll fixes:
--   * a pay line keeps what was typed: its last day (ended_on, ended_at), that it was a mistake (voided_at), and
--     whether the amount is per month or per hour (pay_type)
--   * from that follow the days it is paid (effective_to) and why it stopped (end_reason)
--   * a payslip line knows whether a person typed it (is_manual), so Generate can keep it
--   * a payroll run stores the real payment date, who sent it back to draft and why, and who it leaves out
--   * one login may be an employee of several companies, once in each
-- Existing pay lines are converted once, when effective_to is added.
--
-- Rollback: the release before this one can run on this schema, with these limits.
--   * Setting, changing or removing somebody's pay is refused (pay_type has no default, and a check wants an end_reason
--     with every superseded_at). That is on purpose: it would store half-ended lines, which are paid twice later.
--   * A salary component switched off in that time keeps its open pay lines. After this release is back, switch it off
--     again with a last day.
--   * Generate deletes typed payslip lines and pays by its own rules, as it did before.
-- To undo the schema as well, put back the two unique rules that are replaced here (employees.user_id alone; pay lines
-- per employee, component and start date). Both fail if rows that need the new rules were saved meanwhile.

DO $$ BEGIN CREATE TYPE "PayLineEndReason" AS ENUM ('REPLACED', 'CORRECTED', 'REMOVED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "payment_date" DATE;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "returned_by_id" UUID;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "returned_at" TIMESTAMPTZ(6);
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "return_reason" TEXT;
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "not_calculated" JSONB;

-- One login per company instead of one overall.
ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_user_id_key";
CREATE UNIQUE INDEX IF NOT EXISTS "employees_company_id_user_id_key" ON "employees"("company_id", "user_id");
CREATE INDEX IF NOT EXISTS "employees_user_id_idx" ON "employees"("user_id");

-- The HR tables have forced row-level security: reach every company's rows for this change only.
SELECT set_config('app.allow_unscoped_access', 'true', false);

DO $$
DECLARE
  co RECORD;
  line RECORD;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'payslip_lines' AND column_name = 'is_manual'
  ) THEN
    ALTER TABLE "payslip_lines" ADD COLUMN "is_manual" BOOLEAN NOT NULL DEFAULT false;
    -- Generate always stored a component, and all lines of a payslip at once: a line without a component, or one added
    -- later, was typed by a person.
    UPDATE "payslip_lines" l SET "is_manual" = true
    WHERE l."component_id" IS NULL
       OR l."created_at" > (SELECT min(f."created_at") FROM "payslip_lines" f WHERE f."payslip_id" = l."payslip_id");
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'employee_salary_structure_lines' AND column_name = 'effective_to'
  ) THEN
    ALTER TABLE "employee_salary_structure_lines"
      ADD COLUMN "effective_to" DATE,
      ADD COLUMN "end_reason" "PayLineEndReason",
      ADD COLUMN "ended_on" DATE,
      ADD COLUMN "ended_at" TIMESTAMPTZ(6),
      ADD COLUMN "voided_at" TIMESTAMPTZ(6),
      ADD COLUMN "pay_type" "PayType",
      ADD COLUMN "typed_on" DATE;

    UPDATE "employee_salary_structure_lines" l SET "pay_type" = e."pay_type" FROM "employees" e WHERE e."id" = l."employee_id";
    ALTER TABLE "employee_salary_structure_lines" ALTER COLUMN "pay_type" SET NOT NULL;

    -- Steps 1 to 3 fill in what was typed, step 4 works out the rest from it. replayPayLines in pay-lines.ts must give
    -- the same ends for these rows (test/hr-payroll-conversion.e2e-spec.ts).
    FOR co IN
      SELECT c."company_id" AS id, COALESCE(z."name", 'Asia/Kolkata') AS zone
      FROM (SELECT DISTINCT "company_id" FROM "employee_salary_structure_lines") c
      LEFT JOIN "tenant_regional_settings" r ON r."company_id" = c."company_id"
      LEFT JOIN pg_timezone_names z ON z."name" = r."time_zone"
    LOOP
      UPDATE "employee_salary_structure_lines" SET "typed_on" = ("created_at" AT TIME ZONE co.zone)::date WHERE "company_id" = co.id;

      -- 1. A line that ended without a new one being typed in the same minute was removed. That day (in the company's
      --    calendar) is its last one; removed before it started, it was a mistake. All other ended lines were replaced.
      UPDATE "employee_salary_structure_lines" l
      SET "ended_on" = CASE WHEN d."last_day" >= l."effective_from" THEN d."last_day" END,
          "ended_at" = CASE WHEN d."last_day" >= l."effective_from" THEN l."superseded_at" END,
          "voided_at" = CASE WHEN d."last_day" < l."effective_from" THEN l."superseded_at" END
      FROM (
        SELECT a."id", (a."superseded_at" AT TIME ZONE co.zone)::date AS "last_day"
        FROM "employee_salary_structure_lines" a
        WHERE a."company_id" = co.id AND a."superseded_at" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM "employee_salary_structure_lines" m
            WHERE m."employee_id" = a."employee_id" AND m."component_id" = a."component_id"
              AND (m."created_at", m."id") > (a."created_at", a."id")
              AND m."created_at" BETWEEN a."superseded_at" - interval '1 minute' AND a."superseded_at" + interval '1 minute'
          )
      ) d
      WHERE l."id" = d."id";

      -- 2. Nothing of a switched-off component is paid after the day it was switched off. Also on lines that are not
      --    paid now, so that taking out a later mistake does not bring one back without an end.
      UPDATE "employee_salary_structure_lines" l
      SET "voided_at" = CASE WHEN o."last_day" < l."effective_from" THEN o."updated_at" END,
          "ended_on" = CASE WHEN o."last_day" >= l."effective_from" THEN o."last_day" END,
          "ended_at" = CASE WHEN o."last_day" >= l."effective_from" THEN o."updated_at" END
      FROM (
        SELECT c."id", c."updated_at", (c."updated_at" AT TIME ZONE co.zone)::date AS "last_day"
        FROM "salary_components" c
        WHERE c."company_id" = co.id AND NOT c."is_active"
      ) o
      WHERE l."component_id" = o."id" AND l."voided_at" IS NULL
        AND (l."ended_on" IS NULL OR l."ended_on" > o."last_day");

      -- 3. A line that a later entry starts on or before was corrected by it. The old release also did that to a planned
      --    line; the new rules would keep one that starts after the entry and after the day it was typed, so such a line
      --    counts as taken out. Newest first: an entry that is itself taken out corrects nothing.
      FOR line IN
        SELECT l."id", l."employee_id", l."component_id", l."effective_from", l."created_at"
        FROM "employee_salary_structure_lines" l
        WHERE l."company_id" = co.id AND l."voided_at" IS NULL
        ORDER BY l."created_at" DESC, l."id" DESC
      LOOP
        UPDATE "employee_salary_structure_lines" l
        SET "end_reason" = 'CORRECTED',
            "voided_at" = CASE WHEN NOT m."by_new_rules" THEN COALESCE(l."superseded_at", now()) END
        FROM (
          SELECT bool_or(m."effective_from" = line."effective_from"
                         OR line."effective_from" <= m."typed_on") AS "by_new_rules"
          FROM "employee_salary_structure_lines" m
          WHERE m."employee_id" = line."employee_id" AND m."component_id" = line."component_id"
            AND (m."created_at", m."id") > (line."created_at", line."id")
            AND m."effective_from" <= line."effective_from" AND m."voided_at" IS NULL
        ) m
        WHERE l."id" = line."id" AND m."by_new_rules" IS NOT NULL;
      END LOOP;

      -- 4. What follows: a line taken out never counts; the others run until their last day or the day before the next
      --    line, whichever is first, and without either they are open again.
      UPDATE "employee_salary_structure_lines" SET "end_reason" = 'CORRECTED'
      WHERE "company_id" = co.id AND "voided_at" IS NOT NULL;

      UPDATE "employee_salary_structure_lines" l
      SET "effective_to" = LEAST(n."ended_on", n."next_from" - 1),
          "end_reason" = CASE
            WHEN n."ended_on" < COALESCE(n."next_from", 'infinity') THEN 'REMOVED'
            WHEN n."next_from" IS NOT NULL THEN 'REPLACED'
          END::"PayLineEndReason"
      FROM (
        SELECT a."id", a."ended_on",
               lead(a."effective_from") OVER (PARTITION BY a."employee_id", a."component_id" ORDER BY a."effective_from") AS "next_from"
        FROM "employee_salary_structure_lines" a
        WHERE a."company_id" = co.id AND a."end_reason" IS DISTINCT FROM 'CORRECTED'
      ) n
      WHERE l."id" = n."id";

      UPDATE "employee_salary_structure_lines"
      SET "superseded_at" = CASE WHEN "end_reason" IS NOT NULL THEN COALESCE("superseded_at", "ended_at", "voided_at", now()) END
      WHERE "company_id" = co.id;
    END LOOP;

    ALTER TABLE "employee_salary_structure_lines" ALTER COLUMN "typed_on" SET NOT NULL;
    ALTER TABLE "employee_salary_structure_lines"
      ADD CONSTRAINT "employee_salary_structure_lines_end_check" CHECK (("superseded_at" IS NULL) = ("end_reason" IS NULL));
  END IF;
END $$;

SELECT set_config('app.allow_unscoped_access', '', false);

-- One live line per start date. Corrected lines are left out, so a mistake can be typed again with the
-- same date. (Partial index: Prisma's schema cannot describe it, see EmployeeSalaryStructureLine.)
DROP INDEX IF EXISTS "employee_salary_structure_lines_employee_id_component_id_ef_key";
CREATE UNIQUE INDEX IF NOT EXISTS "employee_salary_structure_lines_live_start_key"
  ON "employee_salary_structure_lines"("employee_id", "component_id", "effective_from")
  WHERE "end_reason" IS DISTINCT FROM 'CORRECTED';
