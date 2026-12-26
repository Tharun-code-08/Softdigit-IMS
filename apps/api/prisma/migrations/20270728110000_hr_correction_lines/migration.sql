-- HR: a line in hr_requests for each request for a correction that was there before, with the same id. By itself, so that it holds
-- no table while it waits for somebody who is changing one of these people. Idempotent.
--
-- Going back: as for hr_request_path.

SELECT set_config('app.allow_unscoped_access', 'true', false);

-- First the people whose lines are written or changed here, in their order. The older server locks a person before it changes their
-- requests, and here the lines would come first: without this the two could wait for each other.
SELECT count(*) FROM (
  SELECT e."id" FROM "employees" e
  WHERE EXISTS (SELECT 1 FROM "hr_correction_requests" c WHERE c."employee_id" = e."id" AND NOT EXISTS (SELECT 1 FROM "hr_requests" r WHERE r."id" = c."id"))
    OR EXISTS (SELECT 1 FROM "hr_requests" q WHERE q."employee_id" = e."id" AND q."path" IS NULL AND q."received_at" <> q."asked_at")
  ORDER BY e."id" FOR NO KEY UPDATE
) AS locked;

-- One that waits goes to HR, or to the Owner for somebody who works for HR, as it did until now.
INSERT INTO "hr_requests" ("id", "company_id", "employee_id", "kind", "status", "key", "reason", "asked_at", "received_at", "decided_at", "decided_by_id", "path", "waiting_as", "waiting_since")
SELECT c."id", c."company_id", c."employee_id", 'CORRECTION', c."status", c."key", c."reason", c."asked_at", c."asked_at", c."decided_at", c."decided_by_id", 'HR_ONLY',
  CASE WHEN c."status" = 'WAITING' THEN hr_correction_turn(c."company_id", c."employee_id") END, c."asked_at"
FROM "hr_correction_requests" c
WHERE NOT EXISTS (SELECT 1 FROM "hr_requests" r WHERE r."id" = c."id")
ORDER BY c."employee_id"
ON CONFLICT ("id") DO NOTHING;

-- Leave that was recorded at once came when it was entered.
UPDATE "hr_requests" SET "received_at" = "asked_at" WHERE "path" IS NULL AND "received_at" <> "asked_at";

SELECT set_config('app.allow_unscoped_access', '', false);
