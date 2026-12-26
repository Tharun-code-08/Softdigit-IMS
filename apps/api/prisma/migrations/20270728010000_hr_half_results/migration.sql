-- HR: a result by hand can be for one half of a day only, because the other half is leave. By itself, so that a release waits
-- for one table of attendance and holds no other one meanwhile. Idempotent.
--
-- Going back: deploy the older server. It shows a result for one half with the other half empty. The older rule, only while no
-- such line exists: "first" IS NOT NULL AND "second" IS NOT NULL in place of the OR.

ALTER TABLE "hr_day_corrections" DROP CONSTRAINT IF EXISTS "hr_day_corrections_content_check";
ALTER TABLE "hr_day_corrections" ADD CONSTRAINT "hr_day_corrections_content_check" CHECK (
    CASE "kind"
        WHEN 'TIMES' THEN ("check_in" IS NOT NULL OR "check_out" IS NOT NULL) AND "first" IS NULL AND "second" IS NULL
        ELSE "check_in" IS NULL AND "check_out" IS NULL AND ("first" IS NOT NULL OR "second" IS NOT NULL)
    END
);
